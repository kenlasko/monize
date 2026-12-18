import {
  Injectable,
  BadRequestException,
  Inject,
  NotFoundException,
  forwardRef,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { Transaction, TransactionStatus } from "./entities/transaction.entity";
import { TransactionSplitService } from "./transaction-split.service";
import {
  assertVoidTransitionAllowedOnRow,
  applyVoidTransitionToMirrorLeg,
  assertMirrorLegVoidTransitionMutable,
} from "./void-status-transition.util";
import { AccountsService } from "../accounts/accounts.service";
import {
  assertStatementBalancePrecision,
  lockStatementAccount,
  upsertAccountStatement,
} from "../accounts/account-statement-write";
import { isTransactionInFuture, todayYMD } from "../common/date-utils";
import {
  RECONCILED_THROUGH_SQL,
  STALE_UNRECONCILED_DAYS,
  staleCutoffDate,
  type StaleUnreconciledSummary,
} from "./stale-reconciliation";
import { tr } from "../i18n/translate";
import { TransactionTransferService } from "./transaction-transfer.service";
import { withScopedDb } from "../common/db/scoped-db";
import { lockTransactionRow } from "../common/db/locks";
import {
  assertReconciledRowsMutable,
  isReconciledUndo,
  reconciledLockedError,
} from "./reconciled-lock.util";
import { roundMoney } from "../common/round.util";
import { assertStatusChangeAccountsOpen } from "./closed-account-status.util";
import {
  loadCurrencyPlacesForRead,
  moneyDecimalsForCode,
} from "../common/currency-places.util";

/** What a transition resolver returns, or it throws to refuse the transition. */
interface ResolvedTransition {
  readonly status: TransactionStatus;
  /** Wipe `reconciled_date`, for the transition that undoes a reconciliation. */
  readonly clearReconciledDate?: boolean;
}

@Injectable()
export class TransactionReconciliationService {
  constructor(
    @Inject(forwardRef(() => AccountsService))
    private accountsService: AccountsService,
    @Inject(forwardRef(() => TransactionSplitService))
    private splitService: TransactionSplitService,
    private dataSource: DataSource,
    @Inject(forwardRef(() => TransactionTransferService))
    private transferService: TransactionTransferService,
  ) {}

  /**
   * Apply one status transition as a compare-and-set against the row's own
   * committed status.
   *
   * Every guard these entry points apply -- "not already reconciled", "not
   * void", "must currently be reconciled" -- is a decision about the *current*
   * status, and so is the balance adjustment: crossing into or out of `VOID` is
   * the only transition that moves money. Reading that status from a snapshot
   * loaded before the transaction made both wrong at once. A request holding a
   * `RECONCILED` snapshot could unreconcile a row another request had since
   * voided: `wasVoid` computed from the snapshot said false, `isVoid` said
   * false, so no balance adjustment ran -- while the row went from VOID back to
   * CLEARED, putting its amount back in the ledger with nothing putting it back
   * in the balance.
   *
   * So the resolver runs here, inside the transaction, against the locked row.
   * `oldStatus` is the version this write actually replaces, and a guard that
   * refuses does so before anything is written.
   */
  private async applyStatusTransition(
    userId: string,
    transactionId: string,
    resolve: (current: TransactionStatus) => ResolvedTransition,
    /** Inside the transaction, after the row lock, before any write. */
    beforeWrite?: (m: EntityManager) => Promise<void>,
  ): Promise<{
    accountId: string;
    balanceMoved: boolean;
    /** Accounts a counterpart or split propagation moved besides the row's own. */
    counterpartAccountIds: string[];
  }> {
    // Whether this write changed the status of a transfer leg, or moved a
    // split's transfer counterparts across the VOID boundary: the history
    // entry's condition. The legs written are always the acting user's own:
    // the mirror leg and a split's counterparts are locked under `userId`,
    // and a cross-owner counterpart is neither locked nor written. A cleared
    // or reconcile change on a split's counterpart leg, or on a split parent
    // that does not cross VOID, records nothing on purpose.
    let recordsTransferChange = false;
    // Securities of embedded investment rows that crossed the VOID boundary
    // with a split parent, repriced by the bond engine after the commit
    // (INV-BOND-005, INV-CACHE-001).
    const touchedSecurityIds = new Set<string>();
    const result = await withScopedDb(this.dataSource, async (m) => {
      // First lock of the transaction: advisory before row locks
      // (`common/db/locks.ts`). If this row is a split parent whose legs carry
      // embedded investment rows, those rows are rebuilt under the holdings
      // advisory lock, and `InvestmentTransactionsService.update()` reaches the
      // same parent the other way round -- advisory lock first, then this
      // parent's `FOR UPDATE`. Taking the advisory lock after the row lock left
      // the two paths each holding the other's next lock (40P01).
      //
      // Unconditional, and before the row is read: what the row is cannot be
      // known without locking it, and the ids come from an unlocked `SELECT`
      // inside the helper, which takes no lock and so may precede the advisory
      // one. A row with no embedded investment legs locks nothing.
      await this.splitService.lockEmbeddedInvestmentScopes(m, userId, [
        transactionId,
      ]);

      const locked = await lockTransactionRow(m, transactionId, userId);
      if (!locked) {
        throw new NotFoundException(
          tr(
            "errors.transactions.notFoundById",
            `Transaction with ID ${transactionId} not found`,
            { id: transactionId },
          ),
        );
      }

      if (beforeWrite) await beforeWrite(m);
      const oldStatus = locked.status as TransactionStatus;

      // Strict reconciled lock. A status change away from RECONCILED is an
      // alteration of a reconciled row, so it is refused here alongside edits
      // and deletes -- otherwise "unreconcile, then edit" is the lock's own
      // bypass, one click from the row it protects.
      //
      // The exception is the row the user reconciled seconds ago: a click is
      // not settled history, and with the lock on the very next click used to
      // be refused, so a misclick on the register's status cell was permanent
      // and the way out was disabling the lock for the whole ledger. The window
      // is asked of the row (`isWithinReconciledUndoWindow`), never of the
      // request, so it is the same ten seconds wherever the click came from.
      const { undoWindowOpen } = await assertReconciledRowsMutable(
        m,
        userId,
        [locked],
        { undoWindowFor: transactionId },
      );

      const { status, clearReconciledDate } = resolve(oldStatus);

      // Inside the window the lock yields to an undo and to nothing else. A
      // VOID moves money, and a ten-second door into it is not what "press it
      // again to take the reconcile back" asked for.
      if (undoWindowOpen && !isReconciledUndo(oldStatus, status)) {
        throw reconciledLockedError();
      }

      // A closed account's rows keep the status they were closed with: the
      // register's status cell reaches this path, so the refusal lives here
      // rather than in any one caller (issue #2681).
      if (status !== oldStatus) {
        await assertStatusChangeAccountsOpen(m, [locked.accountId]);
      }

      const wasVoid = oldStatus === TransactionStatus.VOID;
      const isVoid = status === TransactionStatus.VOID;
      const balanceMoved = wasVoid !== isVoid;

      // Crossing the VOID boundary carries the same obligations here as on
      // every other route: a split-transfer counterpart leg is refused (the
      // pairing belongs to the parent), a mirror transfer leg takes its
      // counterpart with it, and a split parent takes its children's
      // counterparts. Leaving this endpoint without them made
      // PATCH /transactions/:id/status the one door into the divergent-pair
      // states the transfer, split and bulk routes refuse.
      const counterpartAccountIds: string[] = [];
      if (balanceMoved) {
        await assertVoidTransitionAllowedOnRow(m, transactionId);
        // The mirror leg this transition writes is asked the strict lock too,
        // before anything is written (issue #2072).
        if (!locked.isSplit) {
          await assertMirrorLegVoidTransitionMutable(m, userId, locked, status);
        }
      }

      if (
        status !== oldStatus &&
        !locked.isSplit &&
        locked.linkedTransactionId
      ) {
        // The predicate `removeAny` routes on: a transfer with a mirror link,
        // not a split-transfer counterpart (whose link names the split parent).
        const [leg] = await m.query(
          `SELECT t.is_transfer AS "isTransfer",
                  EXISTS (SELECT 1 FROM transaction_splits s
                           WHERE s.linked_transaction_id = t.id) AS "isSplitLeg"
             FROM transactions t WHERE t.id = $1`,
          [transactionId],
        );
        recordsTransferChange =
          leg?.isTransfer === true && leg.isSplitLeg !== true;
      }

      const fields: Partial<Transaction> = { status };
      if (
        status === TransactionStatus.RECONCILED &&
        oldStatus !== TransactionStatus.RECONCILED
      ) {
        fields.reconciledDate = todayYMD();
      } else if (clearReconciledDate) {
        fields.reconciledDate = null;
      }

      if (isTransactionInFuture(locked.transactionDate)) {
        await m.update(Transaction, transactionId, fields);
        if (balanceMoved) {
          await this.accountsService.recalculateCurrentBalance(
            userId,
            locked.accountId,
          );
        }
      } else {
        if (wasVoid && !isVoid) {
          await this.accountsService.updateBalance(
            locked.accountId,
            locked.amount,
          );
        } else if (!wasVoid && isVoid) {
          await this.accountsService.updateBalance(
            locked.accountId,
            -locked.amount,
          );
        }
        await m.update(Transaction, transactionId, fields);
      }

      if (balanceMoved) {
        if (locked.isSplit) {
          // The parent is no transfer, but its transfer lines' counterpart
          // legs change status with it.
          const splitLegs: { id: string }[] = await m.query(
            `SELECT linked_transaction_id AS id FROM transaction_splits
                WHERE transaction_id = $1 AND transfer_account_id IS NOT NULL
                  AND linked_transaction_id IS NOT NULL`,
            [transactionId],
          );
          if (status !== oldStatus && splitLegs.length > 0) {
            recordsTransferChange = true;
          }
          for (const affected of await this.splitService.applyParentStatusToTransferCounterparts(
            m,
            transactionId,
            userId,
            status,
            touchedSecurityIds,
          )) {
            counterpartAccountIds.push(affected);
          }
        } else {
          counterpartAccountIds.push(
            ...(await applyVoidTransitionToMirrorLeg(
              m,
              this.accountsService,
              userId,
              locked,
              status,
            )),
          );
        }
      }

      return {
        accountId: locked.accountId,
        balanceMoved,
        counterpartAccountIds,
      };
    });
    await this.splitService.recomputeBondPricesAfterWrite(
      userId,
      touchedSecurityIds,
    );
    // The single-row status paths of a transfer leg (void, cleared, reconcile,
    // unreconcile, the joint register) land here, so Undo is stopped at each of
    // them; a no-op write records nothing. `bulkReconcile` records its own
    // entry below, and the bulk update's status change its bulk entry.
    if (recordsTransferChange) {
      await this.transferService.recordTransferChangeHistory(
        userId,
        new Map([[userId, transactionId]]),
        "status",
      );
    }
    return result;
  }

  async updateStatus(
    userId: string,
    transactionId: string,
    status: TransactionStatus,
    triggerNetWorthRecalc: (accountId: string, userId: string) => void,
    findOne: (userId: string, id: string) => Promise<Transaction>,
  ): Promise<Transaction> {
    const { accountId, balanceMoved, counterpartAccountIds } =
      await this.applyStatusTransition(userId, transactionId, () => ({
        status,
      }));

    if (balanceMoved) {
      triggerNetWorthRecalc(accountId, userId);
      for (const affected of new Set(counterpartAccountIds)) {
        if (affected !== accountId) triggerNetWorthRecalc(affected, userId);
      }
    }

    return findOne(userId, transactionId);
  }

  async markCleared(
    userId: string,
    transactionId: string,
    isCleared: boolean,
    triggerNetWorthRecalc: (accountId: string, userId: string) => void,
    findOne: (userId: string, id: string) => Promise<Transaction>,
    beforeWrite?: (m: EntityManager) => Promise<void>,
  ): Promise<Transaction> {
    const { accountId, balanceMoved } = await this.applyStatusTransition(
      userId,
      transactionId,
      (current) => {
        if (
          current === TransactionStatus.RECONCILED ||
          current === TransactionStatus.VOID
        ) {
          throw new BadRequestException(
            tr(
              "errors.transactions.cannotChangeClearedStatusOfReconciledOrVoid",
              "Cannot change cleared status of reconciled or void transactions",
            ),
          );
        }
        return {
          status: isCleared
            ? TransactionStatus.CLEARED
            : TransactionStatus.UNRECONCILED,
        };
      },
      beforeWrite,
    );

    if (balanceMoved) {
      triggerNetWorthRecalc(accountId, userId);
    }

    return findOne(userId, transactionId);
  }

  async reconcile(
    userId: string,
    transactionId: string,
    triggerNetWorthRecalc: (accountId: string, userId: string) => void,
    findOne: (userId: string, id: string) => Promise<Transaction>,
  ): Promise<Transaction> {
    const { accountId, balanceMoved } = await this.applyStatusTransition(
      userId,
      transactionId,
      (current) => {
        if (current === TransactionStatus.RECONCILED) {
          throw new BadRequestException(
            tr(
              "errors.transactions.alreadyReconciled",
              "Transaction is already reconciled",
            ),
          );
        }
        if (current === TransactionStatus.VOID) {
          throw new BadRequestException(
            tr(
              "errors.transactions.cannotReconcileVoid",
              "Cannot reconcile a void transaction",
            ),
          );
        }
        return { status: TransactionStatus.RECONCILED };
      },
    );

    if (balanceMoved) {
      triggerNetWorthRecalc(accountId, userId);
    }

    return findOne(userId, transactionId);
  }

  async unreconcile(
    userId: string,
    transactionId: string,
    findOne: (userId: string, id: string) => Promise<Transaction>,
  ): Promise<Transaction> {
    await this.applyStatusTransition(userId, transactionId, (current) => {
      if (current !== TransactionStatus.RECONCILED) {
        throw new BadRequestException(
          tr(
            "errors.transactions.notReconciled",
            "Transaction is not reconciled",
          ),
        );
      }
      return { status: TransactionStatus.CLEARED, clearReconciledDate: true };
    });

    return findOne(userId, transactionId);
  }

  /**
   * Every account the user reconciles that has register rows left outstanding.
   *
   * Scoped to accounts with at least one RECONCILED row -- reconciliation is
   * opt-in per account, and an account nobody reconciles has no overdue rows
   * (`stale-reconciliation.ts` has the reasoning and the two reasons).
   *
   * The counts are disjoint by arithmetic rather than by a second predicate:
   * `missed_count` is the one comparison the database makes, and `overdue` is
   * whatever is left of the selection. That keeps `classifyStaleRow`'s rule --
   * missed wins over overdue -- from having to be written twice in two
   * languages that cannot be diffed.
   *
   * Closed accounts are excluded: their balances are settled and there is
   * nothing the user can act on.
   */
  async getStaleUnreconciled(
    userId: string,
  ): Promise<StaleUnreconciledSummary> {
    const overdueBefore = staleCutoffDate(todayYMD(), STALE_UNRECONCILED_DAYS);

    const rows: {
      account_id: string;
      account_name: string;
      currency_code: string;
      count: string;
      oldest_date: string;
      last_reconciled_date: string;
      missed_count: string;
    }[] = await withScopedDb(this.dataSource, (m) =>
      m.query(
        `WITH reconciled AS (
           SELECT account_id,
                  MAX(${RECONCILED_THROUGH_SQL}) AS last_reconciled_date
             FROM transactions
            WHERE user_id = $1
              AND status = $2
              AND parent_transaction_id IS NULL
            GROUP BY account_id
         )
         SELECT a.id AS account_id,
                a.name AS account_name,
                a.currency_code,
                COUNT(*)::text AS count,
                TO_CHAR(MIN(t.transaction_date), 'YYYY-MM-DD') AS oldest_date,
                TO_CHAR(r.last_reconciled_date, 'YYYY-MM-DD') AS last_reconciled_date,
                COUNT(*) FILTER (
                  WHERE t.transaction_date <= r.last_reconciled_date
                )::text AS missed_count
           FROM transactions t
           JOIN reconciled r ON r.account_id = t.account_id
           JOIN accounts a ON a.id = t.account_id
          WHERE t.user_id = $1
            AND t.parent_transaction_id IS NULL
            AND t.status <> $2
            AND t.status <> $3
            AND a.is_closed = false
            AND (
              t.transaction_date <= r.last_reconciled_date
              OR t.transaction_date < $4::date
            )
          GROUP BY a.id, a.name, a.currency_code, r.last_reconciled_date
          ORDER BY MIN(t.transaction_date) ASC`,
        [
          userId,
          TransactionStatus.RECONCILED,
          TransactionStatus.VOID,
          overdueBefore,
        ],
      ),
    );

    const accounts = rows.map((row) => {
      // Raw selects bypass the entity transformers, so every aggregate arrives
      // as a string and the dates are already TO_CHAR'd above.
      const count = Number(row.count);
      const missedCount = Number(row.missed_count);
      return {
        accountId: row.account_id,
        accountName: row.account_name,
        currencyCode: row.currency_code,
        count,
        oldestDate: row.oldest_date,
        lastReconciledDate: row.last_reconciled_date,
        missedCount,
        overdueCount: count - missedCount,
      };
    });

    return {
      staleAfterDays: STALE_UNRECONCILED_DAYS,
      overdueBefore,
      accounts,
      totalCount: accounts.reduce((sum, account) => sum + account.count, 0),
    };
  }

  async getReconciliationData(
    userId: string,
    accountId: string,
    statementDate: string,
    statementBalance: number,
  ): Promise<{
    transactions: Transaction[];
    reconciledBalance: number;
    clearedBalance: number;
    difference: number;
    /**
     * The account's most recent reconciled date (`RECONCILED_THROUGH_SQL`),
     * or null when it has never been reconciled. The client classifies each listed row against it with
     * the same `classifyStaleRow` rule the reminder count uses, so the row
     * highlight and the badge cannot disagree about what "overdue" means.
     */
    lastReconciledDate: string | null;
    staleAfterDays: number;
    overdueBefore: string;
  }> {
    const overdueBefore = staleCutoffDate(todayYMD(), STALE_UNRECONCILED_DAYS);
    const [
      account,
      transactions,
      reconciledResult,
      clearedResult,
      lastRow,
      places,
    ] = await withScopedDb(this.dataSource, async (m) => {
      const owned = await this.accountsService.findOne(userId, accountId);
      // Every outstanding row is listed, including those dated after the
      // statement date: a row the register dates later than the bank posted
      // it still has to be reachable to be ticked. Which rows start ticked
      // is the client's call (`initialReconcileSelection`).
      const listed = await m
        .getRepository(Transaction)
        .createQueryBuilder("transaction")
        .leftJoinAndSelect("transaction.payee", "payee")
        .leftJoinAndSelect("transaction.category", "category")
        .where("transaction.userId = :userId", { userId })
        .andWhere("transaction.accountId = :accountId", { accountId })
        .andWhere("transaction.parentTransactionId IS NULL")
        .andWhere("transaction.status IN (:...statuses)", {
          statuses: [TransactionStatus.UNRECONCILED, TransactionStatus.CLEARED],
        })
        .orderBy("transaction.transactionDate", "ASC")
        .addOrderBy("transaction.createdAt", "ASC")
        .getMany();
      const reconciled = await m
        .getRepository(Transaction)
        .createQueryBuilder("transaction")
        .select("SUM(transaction.amount)", "sum")
        .where("transaction.userId = :userId", { userId })
        .andWhere("transaction.accountId = :accountId", { accountId })
        .andWhere("transaction.parentTransactionId IS NULL")
        .andWhere("transaction.status = :status", {
          status: TransactionStatus.RECONCILED,
        })
        .getRawOne();
      const cleared = await m
        .getRepository(Transaction)
        .createQueryBuilder("transaction")
        .select("SUM(transaction.amount)", "sum")
        .where("transaction.userId = :userId", { userId })
        .andWhere("transaction.accountId = :accountId", { accountId })
        .andWhere("transaction.parentTransactionId IS NULL")
        .andWhere("transaction.status = :status", {
          status: TransactionStatus.CLEARED,
        })
        .andWhere("transaction.transactionDate <= :statementDate", {
          statementDate,
        })
        .getRawOne();
      // TO_CHAR rather than the entity's DATE transformer: a raw select
      // hands back a driver `Date`, which would serialize as an instant.
      const last: { last_reconciled_date: string | null }[] = await m.query(
        `SELECT TO_CHAR(MAX(${RECONCILED_THROUGH_SQL}), 'YYYY-MM-DD') AS last_reconciled_date
               FROM transactions
              WHERE user_id = $1
                AND account_id = $2
                AND status = $3
                AND parent_transaction_id IS NULL`,
        [userId, accountId, TransactionStatus.RECONCILED],
      );
      // The ledger figures are in the account's currency.
      const currencyPlaces = await loadCurrencyPlacesForRead(m, [
        owned.currencyCode,
      ]);
      return [
        owned,
        listed,
        reconciled,
        cleared,
        last,
        currencyPlaces,
      ] as const;
    });

    // Each figure is in the account's currency and rounded at its precision,
    // so a coin wallet reconciles to the satoshi and a fiat one to four
    // places, with no float residue in the difference the reader must zero.
    const decimals = moneyDecimalsForCode(places, account.currencyCode);
    const reconciledSum = Number(reconciledResult?.sum) || 0;
    const reconciledBalance = roundMoney(
      Number(account.openingBalance) + reconciledSum,
      decimals,
    );

    const clearedSum = Number(clearedResult?.sum) || 0;
    const clearedBalance = roundMoney(reconciledBalance + clearedSum, decimals);

    const difference = roundMoney(statementBalance - clearedBalance, decimals);

    return {
      transactions,
      reconciledBalance,
      clearedBalance,
      difference,
      lastReconciledDate: lastRow[0]?.last_reconciled_date ?? null,
      staleAfterDays: STALE_UNRECONCILED_DAYS,
      overdueBefore,
    };
  }

  async bulkReconcile(
    userId: string,
    accountId: string,
    transactionIds: string[],
    reconciledDate: string,
    statementBalance?: number | null,
  ): Promise<{ reconciled: number }> {
    await this.accountsService.findOne(userId, accountId);

    if (transactionIds.length === 0) {
      return { reconciled: 0 };
    }

    let changedTransferLegId: string | undefined;
    const outcome = await withScopedDb(this.dataSource, async (m) => {
      // The account first (docs/concurrency-and-idempotency.md section 5,
      // rule 1: accounts before transactions), FOR KEY SHARE, owner-scoped.
      // That mode conflicts with the FOR UPDATE the statement routes, the
      // account-document upload and lockAccountsForBalanceWrite (bank sync,
      // import, recalculation) take on the account first, so those serialize
      // with this reconcile rather than cross it, and no statement lands
      // between the PATCH's date read and its commit. It does not conflict
      // with the FOR NO KEY UPDATE a transaction edit's plain balance UPDATE
      // takes after row-locking the transaction, so an edit holding a row
      // locked below never waits on this lock: no cycle (the full reasoning
      // is in account-statement-write.ts). The statement INSERT's foreign-key
      // check takes the same KEY SHARE, already held. A missing or foreign
      // account is refused here, before any row is locked or written.
      const account = await lockStatementAccount(
        m,
        accountId,
        userId,
        "keyShare",
      );
      if (!account) {
        throw new NotFoundException(
          tr("errors.accountStatements.accountNotFound", "Account not found"),
        );
      }
      // The statement balance is refused here, before any row is locked or
      // written, if it carries more places than the account currency allows
      // (INV-MONEY-001); the upsert below repeats the check on its own.
      assertStatementBalancePrecision(statementBalance, account);
      // Locked in ascending id order and re-checked here: the VOID exclusion
      // below is a refusal, so it has to be evaluated against the status this
      // statement is about to overwrite, not against one read a moment earlier.
      const transactions = await m
        .getRepository(Transaction)
        .createQueryBuilder("transaction")
        .where("transaction.id IN (:...ids)", { ids: transactionIds })
        .andWhere("transaction.userId = :userId", { userId })
        .andWhere("transaction.accountId = :accountId", { accountId })
        .orderBy("transaction.id", "ASC")
        .setLock("pessimistic_write")
        .getMany();

      if (transactions.length !== transactionIds.length) {
        throw new BadRequestException(
          tr(
            "errors.transactions.bulkReconcileNotFound",
            "Some transactions were not found or do not belong to the specified account",
          ),
        );
      }

      // Strict reconciled lock. Nothing the reconcile screen offers reaches an
      // already-RECONCILED row -- getReconciliationData does not list them --
      // but the endpoint takes ids, and re-reconciling one would move its
      // reconciled_date. A refusal that only holds for the ids the UI happens
      // to send is not a refusal.
      await assertReconciledRowsMutable(m, userId, transactions);

      // A closed account's rows keep their status (issue #2681). Asked of the
      // rows this statement is about to write, inside its transaction.
      await assertStatusChangeAccountsOpen(
        m,
        transactions
          .filter((t) => t.status !== TransactionStatus.RECONCILED)
          .map((t) => t.accountId),
      );

      const voidTransactions = transactions.filter(
        (t) => t.status === TransactionStatus.VOID,
      );
      if (voidTransactions.length > 0) {
        throw new BadRequestException(
          tr(
            "errors.transactions.cannotReconcileVoidPlural",
            "Cannot reconcile void transactions",
          ),
        );
      }

      await m
        .getRepository(Transaction)
        .createQueryBuilder()
        .update(Transaction)
        .set({
          status: TransactionStatus.RECONCILED,
          reconciledDate: reconciledDate,
        })
        .where("id IN (:...ids)", { ids: transactionIds })
        .andWhere("userId = :userId", { userId })
        .execute();

      // The transfer legs whose status this changed (a split-transfer
      // counterpart is the split parent's, as in `applyStatusTransition`).
      const mirrorLegs = transactions.filter(
        (t) =>
          t.isTransfer &&
          t.linkedTransactionId &&
          !t.isSplit &&
          t.status !== TransactionStatus.RECONCILED,
      );
      if (mirrorLegs.length > 0) {
        const splitLegs: { id: string }[] = await m.query(
          `SELECT linked_transaction_id AS id FROM transaction_splits
            WHERE linked_transaction_id = ANY($1::uuid[])`,
          [mirrorLegs.map((t) => t.id)],
        );
        const splitLegIds = new Set(splitLegs.map((row) => row.id));
        changedTransferLegId = mirrorLegs.find(
          (t) => !splitLegIds.has(t.id),
        )?.id;
      }

      // Finishing a reconciliation records its statement (account documents
      // D4, INV-STATEMENT-001) in this transaction, after every refusal above
      // and every status write, so a refused reconcile leaves no statement and
      // a repeated one leaves one row (the shared upsert), under the account
      // KEY SHARE lock taken at the top of the transaction.
      await upsertAccountStatement(
        m,
        userId,
        account,
        reconciledDate,
        statementBalance,
      );

      return { reconciled: transactions.length };
    });
    // After the commit, one entry for the caller: only their own legs are
    // written, so Undo cannot reach the create and delete reconciled legs.
    if (changedTransferLegId) {
      await this.transferService.recordTransferChangeHistory(
        userId,
        new Map([[userId, changedTransferLegId]]),
        "status",
      );
    }
    return outcome;
  }
}
