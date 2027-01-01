import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { AccountsService } from "../accounts/accounts.service";
import type { DecideBankRowDescriptor } from "../ai/actions/ai-action.types";
import { AiReviewRequestsService } from "../ai-review/ai-review-requests.service";
import { addDaysYMD, todayYMD } from "../common/date-utils";
import {
  lockAccountsForBalanceWrite,
  lockTransactionRows,
} from "../common/db/locks";
import { returnedRows } from "../common/db/query-result";
import { withScopedDb } from "../common/db/scoped-db";
import { roundMoney } from "../common/round.util";
import { tr } from "../i18n/translate";
import { NetWorthService } from "../net-worth/net-worth.service";
import { TransactionStatus } from "../transactions/entities/transaction.entity";
import { TransactionsService } from "../transactions/transactions.service";
import { BANK_SYNC_MONEY_DECIMALS } from "./bank-sync.constants";
import { claimException, claimForExisting } from "./bank-row-claims";
import {
  MAX_BANK_ROW_LOG_ENTRIES,
  type BankRowDecision,
  type BankRowDecisionView,
  type BankRowEntryState,
  type BankRowUndoView,
} from "./bank-row-decisions.types";
import {
  allowedBankRowDecisions,
  loadProposedPair,
  meetsExpectation,
  type WaitingPair,
} from "./bank-row-pairs";
import {
  bankRowChanged,
  bankRowDecisionNotAllowed,
  bankRowNotWaiting,
} from "./bank-row-proposals.service";
import { insertWaitingRow, removeWaitingRows } from "./bank-sync-waiting-rows";

/**
 * How far back an undone row is asked for again. Banks commonly serve about 90
 * days of history and refuse a longer period outright, which would fail every
 * later sync of the account.
 */
export const MAX_REOFFER_AGE_DAYS = 89;

/**
 * `last_success_at` is the day a sync starts its overlap from
 * (`syncWindow`, SYNC_OVERLAP_DAYS = 7). Noon UTC six days after the row puts
 * the start on the row's date or the day before it in every time zone.
 */
const REOFFER_SUCCESS_OFFSET_DAYS = 6;

interface DecisionLogRow {
  id: string;
  bank_account_id: string | null;
  account_id: string;
  account_name: string;
  external_key: string;
  decision: BankRowDecision;
  assistant_name: string | null;
  transaction_id: string | null;
  bank_date: string;
  bank_amount: string;
  currency_code: string;
  bank_payee_text: string | null;
  bank_description: string | null;
  bank_reference: string | null;
  before_date: string;
  before_reference: string | null;
  before_status: TransactionStatus;
  after_date: string;
  after_reference: string | null;
  after_status: TransactionStatus;
  created_at: Date;
  undone_at: Date | null;
}

const LOG_COLUMNS = `
  l.id, l.bank_account_id, l.account_id, a.name AS account_name,
  l.external_key, l.decision, l.assistant_name, l.transaction_id,
  TO_CHAR(l.bank_date, 'YYYY-MM-DD') AS bank_date,
  l.bank_amount::text AS bank_amount, l.currency_code, l.bank_payee_text,
  l.bank_description, l.bank_reference,
  TO_CHAR(l.before_date, 'YYYY-MM-DD') AS before_date,
  l.before_reference, l.before_status,
  TO_CHAR(l.after_date, 'YYYY-MM-DD') AS after_date,
  l.after_reference, l.after_status, l.created_at, l.undone_at`;

function toView(row: DecisionLogRow): BankRowDecisionView {
  return {
    id: row.id,
    decision: row.decision,
    decidedAt: row.created_at.toISOString(),
    assistantName: row.assistant_name,
    accountId: row.account_id,
    accountName: row.account_name,
    transactionId: row.transaction_id,
    bank: {
      date: row.bank_date,
      amount: roundMoney(
        Number(row.bank_amount),
        BANK_SYNC_MONEY_DECIMALS,
      ).toFixed(BANK_SYNC_MONEY_DECIMALS),
      currencyCode: row.currency_code,
      payee: row.bank_payee_text,
      description: row.bank_description,
      reference: row.bank_reference,
    },
    before: {
      date: row.before_date,
      reference: row.before_reference,
      status: row.before_status,
    },
    after: {
      date: row.after_date,
      reference: row.after_reference,
      status: row.after_status,
    },
    undoneAt: row.undone_at?.toISOString() ?? null,
  };
}

/**
 * The write of an approved proposal about a waiting bank row, its log, and its
 * undo (docs/specs/bank-sync-assistant-matches.md sections 5 to 7).
 *
 * **Nothing here decides** (INV-BANKSYNC-005). `apply` is called with the
 * signed card a person approved and writes only while the row, the transaction
 * it looks like and that transaction's date, amount, reference and status are
 * the ones the card showed, all read again under the locks.
 *
 * **Lock order**, the one a sync's write takes: the bank account row, the
 * Monize account (`lockAccountsForBalanceWrite`), the transaction. A sync, a
 * second approval and an undo of the same account queue behind it, and the
 * ledger's unique key is what decides between two claims of one bank row
 * (INV-BANKSYNC-001).
 */
@Injectable()
export class BankRowDecisionsService {
  private readonly logger = new Logger(BankRowDecisionsService.name);

  constructor(
    private readonly dataSource: DataSource,
    @Inject(forwardRef(() => AiReviewRequestsService))
    private readonly requests: AiReviewRequestsService,
    @Inject(forwardRef(() => AccountsService))
    private readonly accounts: AccountsService,
    @Inject(forwardRef(() => NetWorthService))
    private readonly netWorth: NetWorthService,
    @Inject(forwardRef(() => TransactionsService))
    private readonly transactions: TransactionsService,
  ) {}

  /** Write the decision of an approved card. Answers the id of the transaction it is about. */
  async apply(userId: string, card: DecideBankRowDescriptor): Promise<string> {
    const { decision, waitingRowId, transactionId } = card;
    const written = await withScopedDb(this.dataSource, async (m) => {
      const accountId = await this.lockWaitingRowAccount(
        m,
        userId,
        waitingRowId,
      );
      await lockTransactionRows(m, [transactionId], userId);
      const pair = await loadProposedPair(
        m,
        userId,
        accountId,
        waitingRowId,
        transactionId,
      );
      if (pair === null || !meetsExpectation(pair, card.expected)) {
        throw bankRowChanged();
      }
      if (!allowedBankRowDecisions(pair.existing).includes(decision)) {
        throw bankRowDecisionNotAllowed();
      }
      const proposal = await this.requests.markBankMatchApplied(
        m,
        userId,
        card.aiReviewRequestId,
        waitingRowId,
        transactionId,
      );

      const claimed =
        decision === "except"
          ? await claimException(m, userId, accountId, pair.row)
          : await claimForExisting(
              m,
              userId,
              accountId,
              pair.row,
              pair.existing,
              decision,
            );
      if (!claimed) throw bankRowNotWaiting();

      const name = proposal?.assistantName;
      const after = await this.writeLog(
        m,
        userId,
        pair,
        decision,
        typeof name === "string" ? name : null,
      );
      await removeWaitingRows(m, userId, [waitingRowId]);
      await m.query(
        `UPDATE bank_sync_accounts b
            SET held_duplicate_count = LEAST(
                  b.held_duplicate_count,
                  (SELECT COUNT(*)::int FROM bank_sync_waiting_rows w
                    WHERE w.bank_account_id = b.id))
          WHERE b.id = $1 AND b.user_id = $2`,
        [pair.row.bankAccountId, userId],
      );
      if (decision === "merge") {
        await this.accounts.recalculateCurrentBalance(userId, accountId);
      }
      return { accountId, dates: [pair.existing.transactionDate, after.date] };
    });
    if (decision === "merge") {
      this.refreshAfterCommit(userId, written.accountId, written.dates);
    }
    this.logger.log(
      `Bank row ${waitingRowId} decided by an approved proposal: ${decision}`,
    );
    return transactionId;
  }

  /** The newest decisions, undone ones included. */
  async list(userId: string): Promise<BankRowDecisionView[]> {
    return withScopedDb(this.dataSource, async (m) =>
      returnedRows<DecisionLogRow>(
        await m.query(
          `SELECT ${LOG_COLUMNS}
             FROM bank_sync_decision_log l
             JOIN accounts a ON a.id = l.account_id
            WHERE l.user_id = $1
            ORDER BY l.created_at DESC, l.id DESC
            LIMIT $2`,
          [userId, MAX_BANK_ROW_LOG_ENTRIES],
        ),
      ).map(toView),
    );
  }

  /**
   * Take a decision back (spec section 7): a merge gives the transaction its
   * date, reference and status back, every decision releases the bank row's
   * ledger key, and the row waits again where a sync can still read it. Every
   * refusal comes before the first write.
   */
  async undo(userId: string, id: string): Promise<BankRowUndoView> {
    const undone = await withScopedDb(this.dataSource, async (m) => {
      const first = await this.readLog(m, userId, id);
      if (first.bank_account_id !== null) {
        await m.query(
          `SELECT id FROM bank_sync_accounts
            WHERE id = $1 AND user_id = $2 FOR UPDATE`,
          [first.bank_account_id, userId],
        );
      }
      await lockAccountsForBalanceWrite(m, [first.account_id], userId);
      await this.assertAccountOpen(m, userId, first.account_id);
      if (first.transaction_id !== null) {
        await lockTransactionRows(m, [first.transaction_id], userId);
      }
      // Read again under the account's lock, which every undo of it takes.
      const entry = await this.readLog(m, userId, id);
      if (entry.undone_at !== null) {
        throw new ConflictException(
          tr(
            "errors.bankSync.decisionUndone",
            "This decision was already undone.",
          ),
        );
      }
      if (entry.decision === "merge") {
        await this.assertMergeUntouched(m, userId, entry);
      }
      await this.releaseKey(m, userId, entry);
      if (entry.decision === "merge") {
        await m.query(
          `UPDATE transactions
              SET transaction_date = $3::date,
                  reference_number = $4,
                  status = $5,
                  updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND user_id = $2`,
          [
            entry.transaction_id,
            userId,
            entry.before_date,
            entry.before_reference,
            entry.before_status,
          ],
        );
        await this.accounts.recalculateCurrentBalance(userId, entry.account_id);
      }
      const waitsAgain = await this.waitAgain(m, userId, entry);
      await m.query(
        `UPDATE bank_sync_decision_log SET undone_at = CURRENT_TIMESTAMP
          WHERE id = $1 AND user_id = $2`,
        [id, userId],
      );
      return { entry: await this.readLog(m, userId, id), waitsAgain };
    });
    if (undone.entry.decision === "merge") {
      this.refreshAfterCommit(userId, undone.entry.account_id, [
        undone.entry.before_date,
        undone.entry.after_date,
      ]);
    }
    return { entry: toView(undone.entry), waitsAgain: undone.waitsAgain };
  }

  /**
   * Lock the bank account a waiting row belongs to and the Monize account it
   * is linked to, and refuse when the row, the link or the account is no longer
   * usable. Answers the Monize account.
   */
  private async lockWaitingRowAccount(
    m: EntityManager,
    userId: string,
    waitingRowId: string,
  ): Promise<string> {
    const [link] = returnedRows<{ id: string; account_id: string | null }>(
      await m.query(
        `SELECT b.id, b.account_id
           FROM bank_sync_accounts b
          WHERE b.user_id = $1
            AND b.id = (SELECT w.bank_account_id FROM bank_sync_waiting_rows w
                         WHERE w.id = $2 AND w.user_id = $1)
            FOR UPDATE`,
        [userId, waitingRowId],
      ),
    );
    if (!link || link.account_id === null) throw bankRowNotWaiting();
    await lockAccountsForBalanceWrite(m, [link.account_id], userId);
    await this.assertAccountOpen(m, userId, link.account_id);
    // Under the bank account's lock: a sync or an approval that decided the
    // row first has committed, and the row is gone.
    const waiting = returnedRows<{ id: string }>(
      await m.query(
        `SELECT id FROM bank_sync_waiting_rows
          WHERE id = $1 AND user_id = $2 AND bank_account_id = $3
            AND account_id = $4`,
        [waitingRowId, userId, link.id, link.account_id],
      ),
    );
    if (waiting.length === 0) throw bankRowNotWaiting();
    return link.account_id;
  }

  private async assertAccountOpen(
    m: EntityManager,
    userId: string,
    accountId: string,
  ): Promise<void> {
    const [account] = returnedRows<{ is_closed: boolean }>(
      await m.query(
        `SELECT is_closed FROM accounts WHERE id = $1 AND user_id = $2`,
        [accountId, userId],
      ),
    );
    if (account?.is_closed !== false) {
      throw new BadRequestException(
        tr(
          "errors.bankSync.decisionAccountClosed",
          "The account is closed. Reopen it first; nothing was changed.",
        ),
      );
    }
  }

  /** The log entry, its "after" read back from the row the decision left. */
  private async writeLog(
    m: EntityManager,
    userId: string,
    { row, existing }: WaitingPair,
    decision: BankRowDecision,
    assistantName: string | null,
  ): Promise<BankRowEntryState> {
    const after = await this.readEntry(m, userId, existing.id);
    if (after === null) throw bankRowChanged();
    await m.query(
      `INSERT INTO bank_sync_decision_log
         (user_id, bank_account_id, account_id, external_key, decision,
          assistant_name, transaction_id, bank_date, bank_amount, currency_code,
          bank_payee_text, bank_description, bank_reference,
          before_date, before_reference, before_status,
          after_date, after_reference, after_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
               $15, $16, $17, $18, $19)`,
      [
        userId,
        row.bankAccountId,
        row.accountId,
        row.externalKey,
        decision,
        assistantName?.slice(0, 255) ?? null,
        existing.id,
        row.transactionDate,
        row.amount,
        row.currencyCode,
        row.payeeText,
        row.description,
        row.referenceNumber,
        existing.transactionDate,
        existing.referenceNumber,
        existing.status,
        after.date,
        after.reference,
        after.status,
      ],
    );
    return after;
  }

  private async readEntry(
    m: EntityManager,
    userId: string,
    transactionId: string,
  ): Promise<
    (BankRowEntryState & { accountId: string; hasOtherLegs: boolean }) | null
  > {
    const [row] = returnedRows<{
      account_id: string;
      has_other_legs: boolean;
      date: string;
      reference_number: string | null;
      status: TransactionStatus | null;
    }>(
      await m.query(
        `SELECT account_id, (is_transfer OR is_split) AS has_other_legs,
                TO_CHAR(transaction_date, 'YYYY-MM-DD') AS date,
                reference_number, status
           FROM transactions WHERE id = $1 AND user_id = $2`,
        [transactionId, userId],
      ),
    );
    return row
      ? {
          accountId: row.account_id,
          hasOtherLegs: row.has_other_legs === true,
          date: row.date,
          reference: row.reference_number,
          status: row.status ?? TransactionStatus.UNRECONCILED,
        }
      : null;
  }

  private async readLog(
    m: EntityManager,
    userId: string,
    id: string,
  ): Promise<DecisionLogRow> {
    const [row] = returnedRows<DecisionLogRow>(
      await m.query(
        `SELECT ${LOG_COLUMNS}
           FROM bank_sync_decision_log l
           JOIN accounts a ON a.id = l.account_id
          WHERE l.id = $1 AND l.user_id = $2`,
        [id, userId],
      ),
    );
    if (!row) {
      throw new NotFoundException(
        tr(
          "errors.bankSync.decisionNotFound",
          `Bank sync decision with ID ${id} not found`,
          { id },
        ),
      );
    }
    return row;
  }

  /**
   * Refuse to undo a merge whose transaction is gone, reconciled, moved to
   * another account (which this transaction has not locked and would leave
   * with a stale balance) or edited since. One that became a transfer or a
   * split keeps the date the merge gave it: its other legs carry it too.
   */
  private async assertMergeUntouched(
    m: EntityManager,
    userId: string,
    entry: DecisionLogRow,
  ): Promise<void> {
    const now =
      entry.transaction_id === null
        ? null
        : await this.readEntry(m, userId, entry.transaction_id);
    if (now === null) {
      throw new ConflictException(
        tr(
          "errors.bankSync.undoTransactionDeleted",
          "The transaction was deleted, so this merge cannot be undone.",
        ),
      );
    }
    if (now.status === TransactionStatus.RECONCILED) {
      throw new ConflictException(
        tr(
          "errors.bankSync.undoTransactionReconciled",
          "The transaction was reconciled since, so this merge cannot be undone. Unreconcile it first.",
        ),
      );
    }
    if (
      now.accountId !== entry.account_id ||
      (now.hasOtherLegs && entry.before_date !== entry.after_date) ||
      now.date !== entry.after_date ||
      now.reference !== entry.after_reference ||
      now.status !== entry.after_status
    ) {
      throw new ConflictException(
        tr(
          "errors.bankSync.undoTransactionChanged",
          "The transaction was changed since: its date, reference, status or account, or it became a split or a transfer. This merge cannot be undone.",
        ),
      );
    }
  }

  /**
   * Delete the ledger row this decision wrote, and only that one: an exception
   * by its flag, a merge or a keep by the transaction it names (null once that
   * was deleted). Refused when it is not there, because the exception was taken
   * back in the preview.
   */
  private async releaseKey(
    m: EntityManager,
    userId: string,
    entry: DecisionLogRow,
  ): Promise<void> {
    const released = returnedRows<{ id: string }>(
      await m.query(
        `DELETE FROM bank_sync_imported_transactions
          WHERE user_id = $1
            AND account_id = $2
            AND external_key = $3
            AND CASE WHEN $4::boolean
                     THEN excluded_at IS NOT NULL
                     ELSE excluded_at IS NULL
                          AND transaction_id IS NOT DISTINCT FROM $5::uuid END
      RETURNING id`,
        [
          userId,
          entry.account_id,
          entry.external_key,
          entry.decision === "except",
          entry.transaction_id,
        ],
      ),
    );
    if (released.length === 0) {
      throw new ConflictException(
        tr(
          "errors.bankSync.undoKeyReleased",
          "This decision no longer stands: the bank transaction was offered again since. There is nothing to undo.",
        ),
      );
    }
  }

  /**
   * Store the bank row as waiting again and make the next read include it:
   * `last_success_at` says through which day the history is complete, and it no
   * longer is past this row, so it moves back when it is later. False when no
   * sync would read the row: the bank account is gone or linked elsewhere, the
   * row is before the cut-off, or older than banks serve.
   */
  private async waitAgain(
    m: EntityManager,
    userId: string,
    entry: DecisionLogRow,
  ): Promise<boolean> {
    if (
      entry.bank_account_id === null ||
      entry.bank_date < addDaysYMD(todayYMD(), -MAX_REOFFER_AGE_DAYS)
    ) {
      return false;
    }
    const moved = returnedRows<{ id: string }>(
      await m.query(
        `UPDATE bank_sync_accounts
            SET held_duplicate_count = held_duplicate_count + 1,
                last_success_at = CASE
                  WHEN last_success_at IS NULL THEN NULL
                  ELSE LEAST(last_success_at,
                             ($4::date + $5::int + TIME '12:00') AT TIME ZONE 'UTC')
                END,
                backfill_through = CASE
                  WHEN backfill_through IS NULL THEN NULL
                  ELSE LEAST(backfill_through, $4::date - 1) END
          WHERE id = $1 AND user_id = $2 AND account_id = $3
            AND sync_from_date <= $4::date
      RETURNING id`,
        [
          entry.bank_account_id,
          userId,
          entry.account_id,
          entry.bank_date,
          REOFFER_SUCCESS_OFFSET_DAYS,
        ],
      ),
    );
    if (moved.length === 0) return false;
    await insertWaitingRow(
      m,
      {
        userId,
        bankAccountId: entry.bank_account_id,
        accountId: entry.account_id,
        currencyCode: entry.currency_code,
      },
      {
        externalKey: entry.external_key,
        transactionDate: entry.bank_date,
        amount: Number(entry.bank_amount),
        payeeText: entry.bank_payee_text,
        description: entry.bank_description,
        referenceNumber: entry.bank_reference,
      },
    );
    return true;
  }

  /** After the commit: what depends on the date or the status of the transaction (INV-CACHE-001). */
  private refreshAfterCommit(
    userId: string,
    accountId: string,
    dates: readonly string[],
  ): void {
    this.netWorth.triggerDebouncedRecalc(accountId, userId);
    this.transactions.rematchDeliveriesAfterCommit(userId, [...new Set(dates)]);
  }
}
