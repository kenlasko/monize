import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { returnedRows } from "../common/db/query-result";
import { withScopedDb } from "../common/db/scoped-db";
import { EncryptionService } from "../common/encryption/encryption.service";
import { tr } from "../i18n/translate";
import { countWaitingPairs } from "./bank-row-pairs";
import { BANK_SYNC_MONEY_DECIMALS } from "./bank-sync.constants";
import type {
  BankSyncDownloadedRowView,
  BankSyncDownloadedTransactionsView,
  BankSyncRemovedExceptionsView,
} from "./bank-sync-downloads.types";
import { findHeldRows, type HeldLedgerRow } from "./bank-sync-plan-fingerprint";
import { bankAccountNeedsPreview } from "./bank-sync-views";
import {
  loadWaitingRows,
  recountWaitingRows,
  unrecordedRowsThrough,
  upsertWaitingRows,
} from "./bank-sync-waiting-rows";
import type { DateWindow } from "./bank-sync-window";
import type {
  ExplainedBankImport,
  LegacyReferenceKeys,
  PlanEntry,
} from "./bank-transaction-planner";
import { BankSyncAccount } from "./entities/bank-sync-account.entity";
import { BankSyncConnection } from "./entities/bank-sync-connection.entity";

/** One row of a download as it is stored: what the planner read of it. */
type StoredRow = Pick<
  PlanEntry,
  | "outcome"
  | "reason"
  | "externalKey"
  | "transactionDate"
  | "amount"
  | "currencyCode"
  | "payeeText"
  | "description"
  | "referenceNumber"
> & { legacyKeys: LegacyReferenceKeys | null };

/** A stored row that was planned, so the ledger or the waiting rows can name it. */
type StoredPlannedRow = StoredRow & {
  outcome: "planned";
  externalKey: string;
  transactionDate: string;
  amount: number;
  currencyCode: string;
};

/** A download of one bank account, just planned. */
export interface PlannedDownload {
  /** The link the bank was read for: another one by now stores nothing. */
  link: Pick<BankSyncAccount, "id" | "userId" | "accountId">;
  explained: ExplainedBankImport;
  /** Rows the bank had not booked yet. */
  pending: number;
  /** The days the bank answered for. */
  window: DateWindow;
  /** When the provider sent it (ISO 8601). */
  fetchedAt: string;
}

const isPlanned = (row: StoredRow): row is StoredPlannedRow =>
  row.outcome === "planned" &&
  row.externalKey !== null &&
  row.transactionDate !== null &&
  row.amount !== null &&
  row.currencyCode !== null;

/** Newest first, the bank's order within a day, and a row without a date last. */
function byDateDescending(a: StoredRow, b: StoredRow): number {
  const [dateA, dateB] = [a.transactionDate ?? "", b.transactionDate ?? ""];
  return dateA === dateB ? 0 : dateA < dateB ? 1 : -1;
}

/**
 * The read-only list "Downloaded transactions" (docs/specs/bank-sync.md section
 * 7c): what the last download of a bank account held, and what happened to each
 * row since.
 *
 * **What is stored.** A sync or preview whose download is newer than the one
 * listed replaces the account's one stored list (`record`): the fields the
 * planner read of each row, encrypted. Opening a stored SimpleFIN download again
 * therefore replaces nothing. The outcome is never stored with the row: it is
 * read from the ledger and the waiting rows each time, so a decision made since
 * shows, and a list stored by a sync whose write failed says so.
 *
 * **Looking changes nothing.** `view` takes no lease and no row lock, writes
 * nothing and has no provider to ask, so it answers while a sync is running.
 * Nothing is ever imported or reviewed from the list.
 */
@Injectable()
export class BankSyncDownloadsService {
  private readonly logger = new Logger(BankSyncDownloadsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly encryption: EncryptionService,
  ) {}

  /**
   * Keep a download as the account's last one. Under the bank account's row lock
   * and only while it is linked as it was when the bank was read and its
   * connection is not stopped, so a list never outlives the unlink or the
   * disconnect that deleted it, and only when it is newer than the
   * stored one, or the same download answering for days the stored list lacks (a
   * SimpleFIN read that serves the next history batch, or an earlier cut-off
   * date), which the upsert itself decides. It is there to be looked at, so a
   * failure is logged and never fails the sync or the preview; the list then
   * stays the earlier one, with its own time.
   */
  async record(download: PlannedDownload): Promise<void> {
    const { link, explained, pending, window, fetchedAt } = download;
    try {
      const rowsEnc = this.encryption.encrypt(
        JSON.stringify(storedRowsOf(explained)),
      );
      await withScopedDb(this.dataSource, async (m) => {
        await lockOwner(m, link.userId);
        const current = await m.getRepository(BankSyncAccount).findOne({
          where: { id: link.id, userId: link.userId },
          lock: { mode: "pessimistic_write" },
        });
        if (current === null || current.accountId !== link.accountId) return;
        // Stopped while the bank was being read: its lists are deleted then,
        // under this same row lock (`clearSimplefinDownloads`).
        const connection = await m.getRepository(BankSyncConnection).findOne({
          where: { id: current.connectionId, userId: link.userId },
        });
        if (connection?.status !== "active") return;
        await m.query(
          `INSERT INTO bank_sync_last_downloads
             (user_id, bank_account_id, fetched_at, date_from, date_to,
              pending_count, rows_enc)
           VALUES ($1, $2, $3::timestamptz, $4::date, $5::date, $6, $7)
           ON CONFLICT (bank_account_id)
           DO UPDATE SET fetched_at = EXCLUDED.fetched_at,
                         date_from = EXCLUDED.date_from,
                         date_to = EXCLUDED.date_to,
                         pending_count = EXCLUDED.pending_count,
                         rows_enc = EXCLUDED.rows_enc
             WHERE bank_sync_last_downloads.fetched_at < EXCLUDED.fetched_at
                OR (bank_sync_last_downloads.fetched_at = EXCLUDED.fetched_at
                    AND (EXCLUDED.date_from < bank_sync_last_downloads.date_from
                         OR EXCLUDED.date_to > bank_sync_last_downloads.date_to))`,
          [
            link.userId,
            link.id,
            fetchedAt,
            window.dateFrom,
            window.dateTo,
            pending,
            rowsEnc,
          ],
        );
      });
    } catch (error) {
      this.logger.warn(
        `Could not store the last download of bank account ${link.id}: ${error instanceof Error ? error.name : "unknown error"}`,
      );
    }
  }

  /**
   * The list, with what happened to each row by now. Read-only. The waiting rows
   * are read before the ledger: a decision that commits in between takes the row
   * out of the one and into the other, and is then found in the ledger.
   */
  async view(
    userId: string,
    bankAccountId: string,
  ): Promise<BankSyncDownloadedTransactionsView> {
    return withScopedDb(this.dataSource, async (m) => {
      const link = await m
        .getRepository(BankSyncAccount)
        .findOne({ where: { id: bankAccountId, userId } });
      if (!link) throw bankAccountNotFound(bankAccountId);
      const account =
        link.accountId === null
          ? null
          : await m
              .getRepository(Account)
              .findOne({ where: { id: link.accountId, userId } });
      if (!account) throw notLinked();

      const answer = { bankAccountId, currencyCode: account.currencyCode };
      const stored = await this.load(m, userId, bankAccountId);
      if (stored === null) {
        return { ...answer, download: null, missing: "none" };
      }
      if (stored.rows === null) {
        return { ...answer, download: null, missing: "unreadable" };
      }
      const waiting = await loadWaitingRows(m, userId, bankAccountId);
      const held = await findHeldRows(
        m,
        userId,
        account.id,
        stored.rows.filter(isPlanned),
      );
      return {
        ...answer,
        missing: null,
        download: {
          fetchedAt: stored.fetchedAt,
          dateFrom: stored.dateFrom,
          dateTo: stored.dateTo,
          pending: stored.pending,
          rows: [...stored.rows].sort(byDateDescending).map((row) =>
            toRowView(row, {
              held:
                row.externalKey === null
                  ? undefined
                  : held.get(row.externalKey),
              waits: row.externalKey !== null && waiting.has(row.externalKey),
              syncFromDate: link.syncFromDate,
            }),
          ),
        },
      };
    });
  }

  /**
   * Take exceptions back (spec section 7b): delete the ledger rows with these
   * keys that are exceptions (`excluded_at` set and no transaction). A key that
   * is not an exception, such as an imported transaction's, is never touched, so
   * this cannot re-import anything or forget an import. It runs under the bank
   * account's row lock, the one a sync's write holds, so it waits for a write in
   * flight rather than racing it.
   *
   * A row no preview would offer again waits for a decision (`mustWait`,
   * INV-BANKSYNC-005), from what the stored list says about it. A sync can have
   * replaced that list since the person opened it; an exception that would have
   * to wait and is not in it any more is refused (409), and nothing is removed.
   */
  async removeExceptions(
    userId: string,
    bankAccountId: string,
    keys: readonly string[],
  ): Promise<BankSyncRemovedExceptionsView> {
    return withScopedDb(this.dataSource, async (m) => {
      await lockOwner(m, userId);
      const link = await m.getRepository(BankSyncAccount).findOne({
        where: { id: bankAccountId, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!link) throw bankAccountNotFound(bankAccountId);
      const { accountId } = link;
      if (accountId === null) throw notLinked();

      const offered = await this.exceptionRows(m, link, accountId);
      const removed = returnedRows<{
        external_key: string;
        booking_date: string;
      }>(
        await m.query(
          `DELETE FROM bank_sync_imported_transactions
            WHERE user_id = $1
              AND account_id = $2
              AND external_key = ANY($3::varchar[])
              AND excluded_at IS NOT NULL
              AND transaction_id IS NULL
        RETURNING external_key,
                  TO_CHAR(booking_date, 'YYYY-MM-DD') AS booking_date`,
          [userId, accountId, [...new Set(keys)]],
        ),
      );
      if (
        removed.some(
          (row) =>
            // The list's own date decides where it has the row: the bank can
            // have moved it under the same key.
            !offered.has(row.external_key) && mustWait(link, row.booking_date),
        )
      ) {
        throw new ConflictException(
          tr(
            "errors.bankSync.exceptionNotInList",
            "The list of the last download changed since you opened it. Nothing was removed; check the list again.",
          ),
        );
      }
      const waiting = removed
        .flatMap(({ external_key }) => offered.get(external_key) ?? [])
        .filter((row) => mustWait(link, row.transactionDate));
      if (waiting.length > 0) {
        const [{ currencyCode }] = waiting;
        await upsertWaitingRows(
          m,
          { userId, bankAccountId, currencyCode },
          waiting,
        );
        await recountWaitingRows(m, userId, bankAccountId);
        await m.query(
          `UPDATE bank_sync_accounts SET held_duplicate_count = $3
            WHERE id = $1 AND user_id = $2`,
          [
            bankAccountId,
            userId,
            await countWaitingPairs(m, userId, accountId),
          ],
        );
      }
      return { removed: removed.length, waiting: waiting.length };
    });
  }

  /**
   * The rows of the stored list that are exceptions now, by the key the ledger
   * holds them under.
   */
  private async exceptionRows(
    m: EntityManager,
    link: BankSyncAccount,
    accountId: string,
  ): Promise<Map<string, StoredPlannedRow[]>> {
    const byKey = new Map<string, StoredPlannedRow[]>();
    const stored = await this.load(m, link.userId, link.id);
    const rows = (stored?.rows ?? []).filter(isPlanned);
    const held = await findHeldRows(m, link.userId, accountId, rows);
    for (const row of rows) {
      const ledger = held.get(row.externalKey);
      if (ledger?.excluded !== true) continue;
      byKey.set(ledger.key, [...(byKey.get(ledger.key) ?? []), row]);
    }
    return byKey;
  }

  /** The stored list; `rows` is null when it cannot be decrypted. */
  private async load(
    m: EntityManager,
    userId: string,
    bankAccountId: string,
  ): Promise<{
    fetchedAt: string;
    dateFrom: string;
    dateTo: string;
    pending: number;
    rows: StoredRow[] | null;
  } | null> {
    const [row] = returnedRows<{
      id: string;
      fetched_at: Date;
      date_from: string;
      date_to: string;
      pending_count: number;
      rows_enc: string;
    }>(
      await m.query(
        `SELECT d.id, d.fetched_at, d.pending_count, d.rows_enc,
                TO_CHAR(d.date_from, 'YYYY-MM-DD') AS date_from,
                TO_CHAR(d.date_to, 'YYYY-MM-DD') AS date_to
           FROM bank_sync_last_downloads d
          WHERE d.bank_account_id = $1 AND d.user_id = $2`,
        [bankAccountId, userId],
      ),
    );
    if (row === undefined) return null;
    return {
      fetchedAt: row.fetched_at.toISOString(),
      dateFrom: row.date_from,
      dateTo: row.date_to,
      pending: row.pending_count,
      rows: this.decryptRows(row.id, row.rows_enc),
    };
  }

  private decryptRows(id: string, rowsEnc: string): StoredRow[] | null {
    try {
      const rows: unknown = JSON.parse(this.encryption.decrypt(rowsEnc));
      return Array.isArray(rows) ? (rows as StoredRow[]) : null;
    } catch {
      // Stored under another ENCRYPTION_KEY, or damaged: the next download
      // replaces it.
      this.logger.warn(`Stored download ${id} could not be read`);
      return null;
    }
  }
}

/**
 * The owner row before the bank account's: the order SimpleFIN discovery takes
 * them. Storing a first list or a waiting row takes FOR KEY SHARE on the users
 * row through its foreign key anyway; taken only there, after the bank account,
 * it waited on a discovery holding the user FOR UPDATE while that discovery
 * waited on the bank account, and PostgreSQL broke the cycle with 40P01.
 */
async function lockOwner(m: EntityManager, userId: string): Promise<void> {
  await m.query("SELECT id FROM users WHERE id = $1 FOR KEY SHARE", [userId]);
}

/**
 * Delete the stored list of a bank account that is unlinked or linked to another
 * account. In the caller's transaction, which holds the bank account's row lock.
 */
export async function clearLastDownload(
  m: EntityManager,
  userId: string,
  bankAccountId: string,
): Promise<void> {
  await m.query(
    `DELETE FROM bank_sync_last_downloads
      WHERE bank_account_id = $1 AND user_id = $2`,
    [bankAccountId, userId],
  );
}

/**
 * Delete the stored lists of the user's SimpleFIN bank accounts, of one
 * connection or of all. Stopping a SimpleFIN bank and disconnecting SimpleFIN keep
 * the connection rows, so nothing cascades. In the caller's transaction, after it
 * marked the connections: the account rows are locked first, so a download being
 * stored meanwhile is deleted here or finds its connection stopped.
 */
export async function clearSimplefinDownloads(
  m: EntityManager,
  userId: string,
  connectionId: string | null = null,
): Promise<void> {
  const accounts = returnedRows<{ id: string }>(
    await m.query(
      `SELECT a.id
         FROM bank_sync_accounts a
         JOIN bank_sync_connections c ON c.id = a.connection_id
        WHERE a.user_id = $1
          AND c.provider = 'simplefin'
          AND ($2::uuid IS NULL OR c.id = $2::uuid)
        ORDER BY a.id
          FOR UPDATE OF a`,
      [userId, connectionId],
    ),
  );
  await m.query(
    `DELETE FROM bank_sync_last_downloads
      WHERE user_id = $1 AND bank_account_id = ANY($2::uuid[])`,
    [userId, accounts.map(({ id }) => id)],
  );
}

function storedRowsOf({ plan, entries }: ExplainedBankImport): StoredRow[] {
  const legacyKeys = new Map(
    plan.planned.map((row) => [row.externalKey, row.legacyKeys]),
  );
  // A pending row is counted (`pending`), never listed.
  const listed = entries.filter((entry) => entry.outcome !== "pending");
  return listed.map((entry) => ({
    outcome: entry.outcome,
    reason: entry.reason,
    externalKey: entry.externalKey,
    legacyKeys:
      entry.externalKey === null
        ? null
        : (legacyKeys.get(entry.externalKey) ?? null),
    transactionDate: entry.transactionDate,
    amount: entry.amount,
    currencyCode: entry.currencyCode,
    payeeText: entry.payeeText,
    description: entry.description,
    referenceNumber: entry.referenceNumber,
  }));
}

/**
 * Whether an exception of that day has to wait for a decision once it is taken
 * back. On an account that syncs the next sync would otherwise import it unasked,
 * or, once it is older than the days that sync reads, nothing would offer it
 * again. The same holds for a day of a SimpleFIN history batch that is confirmed
 * already (`backfill_through`): the next preview starts after it. A blocked
 * account offers every other row in the preview that confirms it, and a row before
 * the cut-off date is never imported.
 *
 * Not while a count from before issue #3488 stands for rows nobody stored
 * (`unrecordedRowsThrough`): storing one would end that state.
 */
function mustWait(link: BankSyncAccount, bookingDate: string): boolean {
  if (link.syncFromDate !== null && bookingDate < link.syncFromDate) {
    return false;
  }
  if (bankAccountNeedsPreview(link)) {
    return !!link.backfillThrough && bookingDate <= link.backfillThrough;
  }
  return unrecordedRowsThrough(link) === null;
}

/** By the cut-off as it is now: it can have moved since the download. */
const isBeforeCutoff = (row: StoredRow, syncFromDate: string | null): boolean =>
  row.transactionDate !== null &&
  syncFromDate !== null &&
  row.transactionDate < syncFromDate;

function toRowView(
  row: StoredRow,
  now: {
    held: HeldLedgerRow | undefined;
    waits: boolean;
    syncFromDate: string | null;
  },
): BankSyncDownloadedRowView {
  return {
    outcome: outcomeOf(row, now),
    exceptionKey: now.held?.excluded ? now.held.key : null,
    transactionDeleted: now.held?.transactionDeleted ?? false,
    refusalReason: row.reason,
    transactionDate: row.transactionDate,
    amount:
      row.amount === null ? null : row.amount.toFixed(BANK_SYNC_MONEY_DECIMALS),
    currencyCode: row.currencyCode,
    payeeText: row.payeeText,
    description: row.description,
    referenceNumber: row.referenceNumber,
  };
}

function outcomeOf(
  row: StoredRow,
  { held, waits, syncFromDate }: Parameters<typeof toRowView>[1],
): BankSyncDownloadedRowView["outcome"] {
  if (row.outcome === "refused") return "refused";
  if (held !== undefined) {
    return held.excluded ? "excluded" : (held.outcome ?? "in_monize");
  }
  if (waits) return "waiting";
  return isBeforeCutoff(row, syncFromDate) ? "before_cutoff" : "not_imported";
}

function bankAccountNotFound(bankAccountId: string): NotFoundException {
  return new NotFoundException(
    tr(
      "errors.bankSync.bankAccountNotFound",
      `Bank account with ID ${bankAccountId} not found`,
      { id: bankAccountId },
    ),
  );
}

function notLinked(): ConflictException {
  return new ConflictException(
    tr(
      "errors.bankSync.notLinked",
      "This bank account is not linked to an account. Link it first.",
    ),
  );
}
