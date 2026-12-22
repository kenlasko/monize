import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, EntityManager, In } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { withSystemContext } from "../common/db/with-context";
import { isActingForAnotherUser } from "../common/request-context";
import { tr } from "../i18n/translate";
import { Account } from "../accounts/entities/account.entity";
import { Transaction } from "./entities/transaction.entity";
import {
  CreateTransactionOptions,
  CreateTransactionOutcome,
  CreateTransactionPreview,
  DeleteTransactionPreview,
  TransactionsService,
  UpdateTransactionPreview,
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

/** An open account shared with the caller as joint, found by its name. */
export interface JointAccountMatch {
  id: string;
  name: string;
  currencyCode: string;
  ownerUserId: string;
  /** The owner's display label, as the account list shows it. */
  ownerLabel: string;
}

/** What `previewCreate` takes: `TransactionsService.previewCreate`'s input. */
type CreatePreviewInput = Parameters<TransactionsService["previewCreate"]>[1];

/** What `previewUpdate` takes: `TransactionsService.previewUpdate`'s input. */
type UpdatePreviewInput = Parameters<TransactionsService["previewUpdate"]>[2];

/** `TransactionsService.update`'s options, which `updateInAccount` passes on. */
type TransactionUpdateOptions = Parameters<TransactionsService["update"]>[3];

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
 *  - no grantee tags, no splits, no shared-expense link, no account moves, no
 *    transfer rows -- each rejected before anything is written.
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
    options?: {
      /**
       * The revision a card was built from (`previewUpdate`'s `revision`):
       * the owner-identity write refuses (409) when the row moved since.
       */
      expectedRevision?: string | null;
    },
  ): Promise<Transaction> {
    this.assertPlainDto(dto);
    const row = await this.loadRowById(transactionId);
    if (!row) throw this.transactionNotFound(transactionId);
    const access = await this.authorizeRow(realUserId, row, "edit");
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
    // A form, a card or a model resends every field: the row's own free-text
    // payee name sent back unchanged is no new payee, so it is neither
    // created on the owner's ledger nor refused for want of the grant.
    const keepsFreeTextPayee =
      !dto.payeeId &&
      !row.payeeId &&
      dto.payeeName !== undefined &&
      dto.payeeName === row.payeeName;
    const createPayeeIfMissing = keepsFreeTextPayee
      ? false
      : await this.resolveFreeTextPayeePolicy(
          realUserId,
          access.ownerUserId,
          dto,
        );
    return withSystemContext(() =>
      this.transactionsService.update(access.ownerUserId, transactionId, dto, {
        createPayeeIfMissing,
        ...(options?.expectedRevision !== undefined
          ? { expectedRevision: options.expectedRevision }
          : {}),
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
    const access = await this.authorizeRow(realUserId, row, "delete");
    this.assertPlainRow(row, transactionId);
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
    const access = await this.authorizeRow(realUserId, row, "edit");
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
   * The open accounts shared with `realUserId` as joint, in name order, each
   * with its owner: what the assistant and the MCP server match an account
   * name against (issue #2953). None while a delegate acts for the user: the
   * grant is the person's, not the session's. The account rows are readable
   * in the grantee's own session (the migration-134 read arm), as in
   * `JointAccountsService.jointAccountsFor`.
   */
  async openJointAccounts(realUserId: string): Promise<JointAccountMatch[]> {
    if (isActingForAnotherUser(realUserId)) return [];
    const grants = await this.jointAccounts.jointGrantsFor(realUserId);
    if (grants.size === 0) return [];
    const accounts = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Account).find({
        where: { id: In([...grants.keys()]), isClosed: false },
        select: ["id", "name", "currencyCode"],
        order: { name: "ASC", id: "ASC" },
      }),
    );
    return accounts.flatMap((a) => {
      const grant = grants.get(a.id);
      return grant
        ? [
            {
              id: a.id,
              name: a.name,
              currencyCode: a.currencyCode,
              ownerUserId: grant.ownerUserId,
              ownerLabel: grant.ownerLabel,
            },
          ]
        : [];
    });
  }

  /**
   * Refuse, before anything is resolved against the owner's ledger, a create
   * the grant does not allow (no `create` flag, a read-only account type):
   * `jointAccessFor`'s 404 / 403, which `previewCreate` and the commit
   * raise again.
   */
  async assertMayCreate(realUserId: string, accountId: string): Promise<void> {
    await this.jointAccounts.jointAccessFor(realUserId, accountId, "create");
  }

  /**
   * Whether `transactionId` takes the joint path for `userId`: a row the
   * caller does not own, in their own session. A row that does not exist, or
   * one in an account not shared with them, is refused there with the same
   * 404 an owned miss gives, so the answer confirms nothing.
   */
  async takesJointPath(
    userId: string,
    transactionId: string,
  ): Promise<boolean> {
    if (isActingForAnotherUser(userId)) return false;
    return !(await this.ownsRow(userId, transactionId));
  }

  /**
   * The joint row `transactionId` and its owner, after the refusals an `op`
   * on it meets: a missing row (404), a transfer or split row, and the joint
   * grant for `op` (`jointAccessFor`). What the assistant and MCP resolve a
   * row's category against before previewing an edit.
   */
  async jointRowAccess(
    realUserId: string,
    transactionId: string,
    op: "edit" | "delete",
  ): Promise<{ accountId: string; ownerUserId: string }> {
    const row = await this.loadRowById(transactionId);
    if (!row) throw this.transactionNotFound(transactionId);
    const access = await this.authorizeRow(realUserId, row, op);
    this.assertPlainRow(row, transactionId);
    return { accountId: row.accountId, ownerUserId: access.ownerUserId };
  }

  /**
   * The preview of `update` for a card (the assistant and MCP): the same
   * refusals (no tags, no split lines, a plain row, the `edit` grant), then
   * `TransactionsService.previewUpdate` as the OWNER, the identity the commit
   * writes under, so the payee match, category check and revision are the
   * commit's. An unmatched payee name is one the commit creates on the
   * owner's ledger, refused here when the grant does not allow it.
   */
  async previewUpdate(
    realUserId: string,
    transactionId: string,
    input: UpdatePreviewInput,
  ): Promise<UpdateTransactionPreview> {
    const tags =
      (input.tagNames?.length ?? 0) > 0 ||
      (input.removeTagNames?.length ?? 0) > 0 ||
      (input.splitTags?.length ?? 0) > 0;
    this.assertPlainDto({
      tagIds: tags ? [""] : undefined,
      splits: input.splitsAccompany ? [input] : undefined,
    });
    const { ownerUserId } = await this.jointRowAccess(
      realUserId,
      transactionId,
      "edit",
    );
    const preview = await withSystemContext(() =>
      this.transactionsService.previewUpdate(ownerUserId, transactionId, {
        ...input,
        createPayeeIfMissing: true,
      }),
    );
    if (preview.payeeWillBeCreated) {
      await this.resolveFreeTextPayeePolicy(realUserId, ownerUserId, {
        payeeName: preview.payeeName ?? undefined,
      });
    }
    return preview;
  }

  /** The preview of `remove` for a card: the same refusals, read as the owner. */
  async previewDelete(
    realUserId: string,
    transactionId: string,
  ): Promise<DeleteTransactionPreview> {
    const { ownerUserId } = await this.jointRowAccess(
      realUserId,
      transactionId,
      "delete",
    );
    return withSystemContext(() =>
      this.transactionsService.previewDelete(ownerUserId, transactionId),
    );
  }

  /**
   * Edit `transactionId` for `userId` through the path the row takes: the
   * caller's own row through `TransactionsService.update` with `options`
   * whole, a row in an account shared with them as joint through `update`
   * here (the grant re-checked inside the owner-identity write, the card's
   * revision held). On the joint path a tag change or a caller's own
   * `beforeWrite` is refused: tags are personal, and the write's hook is the
   * grant re-check. The door every assistant and MCP commit of a previewed
   * edit goes through.
   */
  async updateInAccount(
    userId: string,
    transactionId: string,
    dto: UpdateTransactionDto,
    options?: TransactionUpdateOptions,
  ): Promise<Transaction> {
    if (!(await this.takesJointPath(userId, transactionId))) {
      return this.transactionsService.update(
        userId,
        transactionId,
        dto,
        options,
      );
    }
    this.assertPlainDto({
      tagIds:
        (options?.addTagNames?.length ?? 0) > 0 ||
        (options?.removeTagIds?.length ?? 0) > 0 ||
        (options?.splitTagChanges?.length ?? 0) > 0
          ? [""]
          : undefined,
    });
    // A caller's hook (an AI review request marking itself applied) belongs
    // to the user's own rows; the owned path would not find this row either.
    if (options?.beforeWrite) {
      throw this.transactionNotFound(transactionId);
    }
    return this.update(userId, transactionId, dto, {
      expectedRevision: options?.expectedRevision,
    });
  }

  /**
   * Delete `transactionId` for `userId` through the path the row takes: the
   * caller's own row through `TransactionsService.removeAny` (a transfer's
   * pair with it), a row in an account shared with them as joint through
   * `remove` here. Returns the ids removed when `reportRemoved` asks, as
   * `removeAny` does.
   */
  async removeInAccount(
    userId: string,
    transactionId: string,
    options?: { reportRemoved?: boolean },
  ): Promise<string[]> {
    if (!(await this.takesJointPath(userId, transactionId))) {
      return this.transactionsService.removeAny(
        userId,
        transactionId,
        undefined,
        options,
      );
    }
    await this.remove(userId, transactionId);
    return options?.reportRemoved ? [transactionId] : [];
  }

  /** The owner's category names for a joint account the caller may read. */
  async ownerCategoryNames(
    realUserId: string,
    accountId: string,
  ): Promise<string[]> {
    const { categories } = await this.jointAccounts.jointReferenceData(
      realUserId,
      accountId,
    );
    return categories.map((c) => c.name);
  }

  /**
   * The preview of `createWithOutcome` for a card (the assistant and MCP):
   * the same refusals, then `TransactionsService.previewCreate` as the OWNER,
   * the identity the commit writes under, so the payee match, the category
   * check and the owner's rules are the ones the commit applies. A payee name
   * no owner payee matches is one the commit creates on the owner's ledger,
   * so it is previewed as created and refused here when the grant does not
   * allow it, as the commit would.
   */
  async previewCreate(
    realUserId: string,
    input: CreatePreviewInput,
  ): Promise<CreateTransactionPreview> {
    this.assertPlainDto({ splits: input.hasSplits ? [input] : undefined });
    const access = await this.jointAccounts.jointAccessFor(
      realUserId,
      input.accountId,
      "create",
    );
    const preview = await withSystemContext(() =>
      this.transactionsService.previewCreate(access.ownerUserId, {
        ...input,
        createPayeeIfMissing: true,
        // `createWithOutcome` writes with `actorIsNotOwner`: the owner's
        // structural rules (transfer, split) are skipped there, and here.
        actorIsNotOwner: true,
      }),
    );
    if (preview.payeeWillBeCreated) {
      await this.resolveFreeTextPayeePolicy(realUserId, access.ownerUserId, {
        payeeName: preview.payeeName ?? undefined,
      });
    }
    return preview;
  }

  /**
   * Create a row in `dto.accountId` for `userId` through the path the
   * account takes: the caller's own account through
   * `TransactionsService.create`, an account shared with them as joint
   * through `create` here (which authorizes the grant and writes as the
   * owner), the branch `POST /transactions` takes. The door every assistant
   * and MCP commit of a previewed create goes through, so a card built for a
   * joint account commits on the joint path.
   *
   * `options` apply to the caller's own account only. On the joint path the
   * grant decides whether an unmatched payee name is created on the owner's
   * ledger (a joint row never carries a payee as free text), so a caller
   * that means "do not create" refuses that row in its preview, as
   * `TransactionToolPrepService` does, before it reaches this door.
   */
  async createInAccount(
    userId: string,
    dto: CreateTransactionDto,
    options?: CreateTransactionOptions,
  ): Promise<Transaction> {
    if (
      isActingForAnotherUser(userId) ||
      (await this.crossOwnerAccess.isAccountOwnedBy(dto.accountId, userId))
    ) {
      return this.transactionsService.create(userId, dto, options);
    }
    return this.create(userId, dto);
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
  private assertPlainDto(dto: {
    tagIds?: string[];
    splits?: unknown[];
    sharedEntryId?: string;
  }): void {
    if (dto.sharedEntryId) {
      throw new BadRequestException(
        tr(
          "errors.delegation.jointSharedEntryNotAllowed",
          "Shared expense links are personal, so a transaction in a shared account cannot be linked to a shared expense. Save it without the link.",
        ),
      );
    }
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
   * The joint grant for `op` on the account `row` sits in, decided before
   * anything about the row is said: a row in an account not shared with the
   * caller is the same 404 as a row that does not exist, never its account's
   * 404, nor a "this is a transfer" that would confirm it is there.
   */
  private async authorizeRow(
    realUserId: string,
    row: Transaction,
    op: DelegateOperation,
  ): Promise<Awaited<ReturnType<JointAccountsService["jointAccessFor"]>>> {
    try {
      return await this.jointAccounts.jointAccessFor(
        realUserId,
        row.accountId,
        op,
      );
    } catch (err) {
      if (err instanceof NotFoundException) {
        throw this.transactionNotFound(row.id);
      }
      throw err;
    }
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
