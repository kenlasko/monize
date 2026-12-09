import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { withSystemContext } from "../common/db/with-context";
import { tr } from "../i18n/translate";
import { Transaction } from "./entities/transaction.entity";
import {
  CreateTransactionOutcome,
  TransactionsService,
} from "./transactions.service";
import { JointAccountsService } from "../delegation/joint-accounts.service";
import { CrossOwnerAccessService } from "../delegation/cross-owner-access.service";
import { DelegateOperation } from "../delegation/decorators/delegate-access.decorator";
import { AccountDelegate } from "../delegation/entities/account-delegate.entity";
import { CreateTransactionDto } from "./dto/create-transaction.dto";
import { UpdateTransactionDto } from "./dto/update-transaction.dto";
import {
  lockAccountsForBalanceWrite,
  lockCategoryOwnerShared,
  lockTransactionRow,
} from "../common/db/locks";
import { markSuperseded } from "../common/db/delete-audit";
import { assertNothingLeftBehind, movedRowCreateDto } from "./joint-move.util";

/**
 * Grantee writes on a joint account's register (joint-accounts spec, W1).
 *
 * A joint row belongs to the OWNER: the row is created/updated/deleted by
 * running the existing TransactionsService operation with the owner's user id
 * under the audited withSystemContext bypass -- reusing its balance math,
 * validation and net-worth recalc wholesale -- but only AFTER this service
 * has fully decided authorization (joint grant + op flag + account-type
 * policy) and the v1 reference-data policy:
 *
 *  - category/payee ids are validated against the OWNER's ledger (the reused
 *    operation does this by construction, since it runs as the owner);
 *  - free-text payee entry is allowed only when the delegation grants
 *    payees_can_create (it auto-creates on the owner's ledger);
 *  - no grantee tags, no splits, no account moves, no transfer rows -- each
 *    rejected before anything is written.
 *
 * One move is supported: the caller's OWN row into a joint account
 * (`moveIntoJoint`, issue #2954). It is the joint create of a new owner row
 * plus the delete of the original, in one transaction.
 *
 * Every check that can refuse runs before the system-context window opens;
 * nothing user-controlled selects rows inside it beyond the validated ids.
 * The grant is then asserted once more inside the write's own transaction
 * (`stillAuthorized`), because the decision was read in another transaction
 * and a revoke, or the owner moving the row out of the joint account, can
 * commit in between (A26-M04).
 */
@Injectable()
export class JointRegisterService {
  private readonly logger = new Logger(JointRegisterService.name);

  constructor(
    private dataSource: DataSource,
    private jointAccounts: JointAccountsService,
    private transactionsService: TransactionsService,
    private crossOwnerAccess: CrossOwnerAccessService,
  ) {}

  /**
   * The re-check run inside the owner-identity write, after its row lock and
   * before its first write: the joint grant for `op` still held, and -- for an
   * existing row -- the row still in the account that grant names. `FOR
   * SHARE` on the delegation makes a revoke wait for this write to commit.
   */
  private stillAuthorized(
    realUserId: string,
    accountId: string,
    op: DelegateOperation,
    transactionId?: string,
  ): (m: EntityManager) => Promise<void> {
    return async (m) => {
      if (transactionId) {
        const rows: { account_id: string }[] = await m.query(
          `SELECT account_id FROM transactions WHERE id = $1`,
          [transactionId],
        );
        if (rows[0]?.account_id !== accountId) {
          throw this.transactionNotFound(transactionId);
        }
      }
      await this.crossOwnerAccess.assertAccessStillHeld(
        m,
        realUserId,
        accountId,
        op,
        { joint: true },
      );
    };
  }

  async create(
    realUserId: string,
    dto: CreateTransactionDto,
  ): Promise<Transaction> {
    const outcome = await this.createWithOutcome(realUserId, dto);
    return outcome.transaction;
  }

  /** `create`, saying whether the row already existed under its `externalId`. */
  async createWithOutcome(
    realUserId: string,
    dto: CreateTransactionDto,
  ): Promise<CreateTransactionOutcome> {
    this.assertPlainDto(dto);
    const access = await this.jointAccounts.jointAccessFor(
      realUserId,
      dto.accountId,
      "create",
    );
    const createPayeeIfMissing = await this.resolveFreeTextPayeePolicy(
      realUserId,
      access.ownerUserId,
      dto,
    );
    return withSystemContext(() =>
      this.transactionsService.createWithOutcome(access.ownerUserId, dto, {
        createPayeeIfMissing,
        // The grantee is the actor and the owner the row's user: the owner's
        // structural rules (transfer, split) must not run on it, or the
        // grantee would move, and be shown, the owner's other accounts.
        actorIsNotOwner: true,
        beforeWrite: this.stillAuthorized(realUserId, dto.accountId, "create"),
      }),
    );
  }

  async update(
    realUserId: string,
    transactionId: string,
    dto: UpdateTransactionDto,
  ): Promise<Transaction> {
    this.assertPlainDto(dto);
    const row = await this.loadRowById(transactionId);
    if (!row) throw this.transactionNotFound(transactionId);
    this.assertPlainRow(row, transactionId);
    if (dto.accountId && dto.accountId !== row.accountId) {
      // Account moves are owner-only: the row must stay in the joint account.
      throw new ForbiddenException(
        tr(
          "errors.transactions.jointAccountMoveLocked",
          "Transactions in a shared account cannot be moved to another account.",
        ),
      );
    }
    const access = await this.jointAccounts.jointAccessFor(
      realUserId,
      row.accountId,
      "edit",
    );
    const createPayeeIfMissing = await this.resolveFreeTextPayeePolicy(
      realUserId,
      access.ownerUserId,
      dto,
    );
    return withSystemContext(() =>
      this.transactionsService.update(access.ownerUserId, transactionId, dto, {
        createPayeeIfMissing,
        beforeWrite: this.stillAuthorized(
          realUserId,
          row.accountId,
          "edit",
          transactionId,
        ),
      }),
    );
  }

  /**
   * Whether this edit of the caller's own row names one of their joint
   * accounts as its new account: the move `moveIntoJoint` performs. Any other
   * account, including another owner's account shared without the joint
   * flag, stays on the owner-scoped update, which knows only own accounts.
   */
  async isMoveIntoJoint(
    realUserId: string,
    dto: UpdateTransactionDto,
  ): Promise<boolean> {
    if (!dto.accountId) return false;
    const jointIds = await this.jointAccounts.jointAccountIdSetFor(realUserId);
    return jointIds.has(dto.accountId);
  }

  /**
   * Move the caller's own row into a joint account (issue #2954).
   *
   * A joint row belongs to the owner and carries the owner's payee and
   * category, so the row cannot change accounts in place: the move writes a
   * new row on the owner's ledger, exactly as the joint create does (grant,
   * type policy, free-text payee rule, owner-ledger reference ids, grant
   * re-asserted inside the write), and removes the original through the one
   * delete path, which reverses what it contributed to the caller's account.
   * Both run in ONE system-context transaction, so either both balances move
   * or neither does; the original's deleted-transactions record is marked
   * superseded by the new row, so the move is not listed as a deletion.
   *
   * Refused, with nothing written, when the original is a transfer or a split,
   * or carries tags, attachments or a linked warranty: those are the caller's
   * and cannot go onto the owner's row (refused rather than dropped).
   */
  async moveIntoJoint(
    realUserId: string,
    transactionId: string,
    dto: UpdateTransactionDto,
  ): Promise<Transaction> {
    const targetAccountId = dto.accountId;
    if (!targetAccountId) throw this.transactionNotFound(transactionId);
    this.assertNoSplits(dto);
    // Own scope: the row is the caller's, or this 404s like any other edit.
    const own = await this.transactionsService.findOne(
      realUserId,
      transactionId,
    );
    this.assertPlainRow(own, transactionId);
    const access = await this.jointAccounts.jointAccessFor(
      realUserId,
      targetAccountId,
      "create",
    );
    const ownerUserId = access.ownerUserId;
    const target = {
      id: targetAccountId,
      currencyCode: access.account.currencyCode,
    };
    // The payee rule is the joint create's, over the payee the new row will
    // carry (the edit's, else the original's): refused here before anything
    // opens, and decided again inside the write below.
    await this.resolveFreeTextPayeePolicy(
      realUserId,
      ownerUserId,
      movedRowCreateDto(own, dto, target),
    );

    // What each half moved, dispatched after the commit (INV-CACHE-001).
    const removed = {
      accountIds: new Set<string>(),
      securityIds: new Set<string>(),
    };
    const createdEffects = {
      accountIds: new Set<string>(),
      securityIds: new Set<string>(),
      settledScheduleIds: new Set<string>(),
    };
    const moved = await withSystemContext(() =>
      withScopedDb(this.dataSource, async (m) => {
        // Advisory before row locks (`common/db/locks.ts`): the create below
        // takes the owner's category lock again, re-entrantly.
        await lockCategoryOwnerShared(m, ownerUserId);
        const locked = await lockTransactionRow(m, transactionId, realUserId);
        if (!locked) throw this.transactionNotFound(transactionId);
        // The authoritative values, read under the lock just taken.
        const row = await m
          .getRepository(Transaction)
          .findOne({ where: { id: transactionId, userId: realUserId } });
        if (!row) throw this.transactionNotFound(transactionId);
        this.assertPlainRow(row, transactionId);
        await assertNothingLeftBehind(m, transactionId, dto.tagIds);
        // Both balances this move writes, locked together in id order before
        // either half does (`common/db/locks.ts`): two grantees moving into
        // each other's joint accounts at once would otherwise each hold their
        // own account and wait on the other's.
        await lockAccountsForBalanceWrite(m, [
          locked.accountId,
          targetAccountId,
        ]);

        await this.transactionsService.remove(realUserId, transactionId, {
          // A move is one user action across two ledgers; neither half is an
          // undoable entry of its own.
          recordHistory: false,
          deferDerivedRecompute: removed,
        });
        const body = movedRowCreateDto(row, dto, target);
        const created = await this.transactionsService.createWithOutcome(
          ownerUserId,
          body,
          {
            // Decided again over the locked row: a payee a concurrent edit
            // changed since the check above is held to the same rule.
            createPayeeIfMissing: await this.resolveFreeTextPayeePolicy(
              realUserId,
              ownerUserId,
              body,
            ),
            actorIsNotOwner: true,
            recordHistory: false,
            deferDerivedRecompute: createdEffects,
            beforeWrite: this.stillAuthorized(
              realUserId,
              targetAccountId,
              "create",
            ),
          },
        );
        await markSuperseded(m, realUserId, [
          { oldId: transactionId, newId: created.transaction.id },
        ]);
        return created.transaction;
      }),
    );

    // After the commit (INV-CACHE-001): the caller's side under their own
    // identity, the owner's side under the system context the create ran in
    // (the owner's schedules and accounts are not the caller's to read). The
    // move has committed, so a failure here is logged, never reported as a
    // failed move: a retry would find the original gone.
    await this.dispatchAfterCommit(() =>
      this.transactionsService.dispatchDeferredRecompute(realUserId, removed),
    );
    await this.dispatchAfterCommit(() =>
      withSystemContext(() =>
        this.transactionsService.dispatchDeferredRecompute(
          ownerUserId,
          createdEffects,
        ),
      ),
    );
    return moved;
  }

  /** A committed move's derived-state dispatch: logged, never rethrown. */
  private async dispatchAfterCommit(
    dispatch: () => Promise<void>,
  ): Promise<void> {
    try {
      await dispatch();
    } catch (error) {
      this.logger.warn(
        `Derived-state recompute after a joint move failed: ${
          error instanceof Error ? error.message : String(error)
        }. The move committed; the next recompute of the account corrects it.`,
      );
    }
  }

  async remove(realUserId: string, transactionId: string): Promise<void> {
    const row = await this.loadRowById(transactionId);
    if (!row) throw this.transactionNotFound(transactionId);
    this.assertPlainRow(row, transactionId);
    const access = await this.jointAccounts.jointAccessFor(
      realUserId,
      row.accountId,
      "delete",
    );
    await withSystemContext(() =>
      this.transactionsService.remove(access.ownerUserId, transactionId, {
        beforeWrite: this.stillAuthorized(
          realUserId,
          row.accountId,
          "delete",
          transactionId,
        ),
      }),
    );
  }

  /** Cleared toggle: an edit-class status flip on the owner's row. */
  async markCleared(
    realUserId: string,
    transactionId: string,
    isCleared: boolean,
  ): Promise<Transaction> {
    const row = await this.loadRowById(transactionId);
    if (!row) throw this.transactionNotFound(transactionId);
    const access = await this.jointAccounts.jointAccessFor(
      realUserId,
      row.accountId,
      "edit",
    );
    return withSystemContext(() =>
      this.transactionsService.markCleared(
        access.ownerUserId,
        transactionId,
        isCleared,
        {
          beforeWrite: this.stillAuthorized(
            realUserId,
            row.accountId,
            "edit",
            transactionId,
          ),
        },
      ),
    );
  }

  /**
   * The v1 free-text payee rule: a name without a payeeId either auto-creates
   * on the owner's ledger (delegation grants payees_can_create) or is
   * rejected -- never stored as unlinked free text, which would put
   * grantee-typed strings on owner rows with no way to manage them.
   */
  private async resolveFreeTextPayeePolicy(
    realUserId: string,
    ownerUserId: string,
    dto: { payeeId?: string; payeeName?: string },
  ): Promise<boolean> {
    if (dto.payeeId || !dto.payeeName?.trim()) return false;
    const delegation = await withScopedDb(this.dataSource, (manager) =>
      manager.getRepository(AccountDelegate).findOne({
        where: {
          ownerUserId,
          delegateUserId: realUserId,
          status: "active",
        },
        select: ["id", "payeesCanCreate"],
      }),
    );
    if (!delegation?.payeesCanCreate) {
      throw new ForbiddenException(
        tr(
          "errors.delegation.jointPayeeCreateNotGranted",
          "The account owner has not granted you permission to create payees. Pick one of their existing payees instead.",
        ),
      );
    }
    return true;
  }

  /** DTO shapes a grantee may not write to an owner's row (R1 policy). */
  private assertPlainDto(dto: { tagIds?: string[]; splits?: unknown[] }): void {
    if (dto.tagIds && dto.tagIds.length > 0) {
      throw new BadRequestException(
        tr(
          "errors.delegation.jointTagsNotAllowed",
          "Tags are personal, so they cannot be set on a shared account's transactions.",
        ),
      );
    }
    this.assertNoSplits(dto);
  }

  private assertNoSplits(dto: { splits?: unknown[] }): void {
    if (dto.splits && dto.splits.length > 0) {
      throw new BadRequestException(
        tr(
          "errors.delegation.jointSplitsNotAllowed",
          "Split transactions in a shared account can only be managed by the owner.",
        ),
      );
    }
  }

  /** Row shapes a grantee may not mutate through the plain register path. */
  private assertPlainRow(row: Transaction, transactionId: string): void {
    if (row.isTransfer) {
      throw new BadRequestException(
        tr(
          "errors.delegation.jointTransferRowLocked",
          "This is a transfer. Use the transfer editor instead.",
        ),
      );
    }
    if (row.isSplit || row.parentTransactionId) {
      throw new BadRequestException(
        tr(
          "errors.delegation.jointSplitsNotAllowed",
          "Split transactions in a shared account can only be managed by the owner.",
        ),
      );
    }
    void transactionId;
  }

  /**
   * Whether the row exists under the caller's own scope. The controller uses
   * this to branch between the ordinary owner-scoped path and the joint
   * path, instead of catching NotFoundException -- the owner-scoped
   * operations also 404 on missing categories/payees, and a catch would
   * misroute those onto the joint path.
   */
  ownsRow(userId: string, id: string): Promise<boolean> {
    return withScopedDb(this.dataSource, (m) =>
      m.getRepository(Transaction).exists({ where: { id, userId } }),
    );
  }

  /**
   * Authorization-decision read (loadLegById pattern): the row is loaded by
   * id with no user filter, only so its accountId can be authorized via
   * jointAccessFor before any derived data or mutation proceeds.
   */
  private loadRowById(id: string): Promise<Transaction | null> {
    return withSystemContext(() =>
      withScopedDb(this.dataSource, (m) =>
        m.getRepository(Transaction).findOne({ where: { id } }),
      ),
    );
  }

  /** Same 404 shape as the owner-scoped lookup. */
  private transactionNotFound(id: string): NotFoundException {
    return new NotFoundException(
      tr(
        "errors.transactions.notFoundById",
        `Transaction with ID ${id} not found`,
        { id },
      ),
    );
  }
}
