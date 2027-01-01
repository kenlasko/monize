import type { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import type { DateWindow } from "./bank-sync-window";
import { readerDay } from "./bank-sync-window";
import type { PlannedBankRow } from "./bank-transaction-planner";
import type { BankSyncAccount } from "./entities/bank-sync-account.entity";

/**
 * The rows of a bank account waiting for the person to decide
 * (docs/specs/bank-sync.md section 7b, INV-BANKSYNC-005): the one place that
 * reads and writes `bank_sync_waiting_rows`. Every function runs in the
 * caller's transaction, which holds the `bank_sync_accounts` row lock, so the
 * rows and `bank_sync_accounts.waiting_row_count` cannot drift apart.
 */
export interface WaitingRow {
  /**
   * False once the person confirmed a preview the bank did not list the row in
   * (`unlisted_at`). It no longer counts as waiting, but it is still not
   * imported unasked if the bank lists it again.
   */
  listed: boolean;
  /** The stored booking date, `YYYY-MM-DD`. */
  bookingDate: string;
  /** When it was first left undecided. */
  since: Date;
}

/** The account's undecided rows, by external key. */
export async function loadWaitingRows(
  m: EntityManager,
  userId: string,
  bankAccountId: string,
): Promise<Map<string, WaitingRow>> {
  const rows = returnedRows<{
    external_key: string;
    listed: boolean;
    booking_date: string;
    created_at: Date;
  }>(
    await m.query(
      `SELECT w.external_key, (w.unlisted_at IS NULL) AS listed,
              TO_CHAR(w.booking_date, 'YYYY-MM-DD') AS booking_date,
              w.created_at
         FROM bank_sync_waiting_rows w
        WHERE w.bank_account_id = $1 AND w.user_id = $2`,
      [bankAccountId, userId],
    ),
  );
  return new Map(
    rows.map((row) => [
      row.external_key,
      {
        listed: row.listed,
        bookingDate: row.booking_date,
        since: row.created_at,
      },
    ]),
  );
}

/**
 * The booking dates of the account's rows that wait, oldest first, which a
 * preview and its confirmation read back to (`bankReadFor`). A row the bank
 * stopped listing (`unlisted_at`) is not looked for.
 */
export async function waitingBookingDates(
  m: EntityManager,
  userId: string,
  bankAccountId: string,
): Promise<string[]> {
  const rows = returnedRows<{ booking_date: string }>(
    await m.query(
      `SELECT DISTINCT TO_CHAR(w.booking_date, 'YYYY-MM-DD') AS booking_date
         FROM bank_sync_waiting_rows w
        WHERE w.bank_account_id = $1 AND w.user_id = $2
          AND w.unlisted_at IS NULL
        ORDER BY booking_date`,
      [bankAccountId, userId],
    ),
  );
  return rows.map((row) => row.booking_date);
}

/**
 * The last day a new row may be one an earlier write left undecided without
 * storing it, or null when every undecided row is stored. A release before
 * issue #3488 counted the possible duplicates it held and kept no record of
 * them, nor of the rows skipped beside them; the account was not synced again
 * until they were decided. Every write since stores each row it holds, so a held
 * count above the waiting count is that state, and the first write after the
 * upgrade ends it. What that earlier write could see and did not import is still
 * undecided, so a row up to its day waits instead of being imported unasked. A
 * failed sync read nothing, so it leaves that day alone (`recordFailure` in
 * `bank-sync.service.ts`).
 */
export function unrecordedRowsThrough(
  link: Pick<
    BankSyncAccount,
    "heldDuplicateCount" | "waitingRowCount" | "lastSyncedAt"
  >,
): string | null {
  return link.heldDuplicateCount > link.waitingRowCount &&
    link.lastSyncedAt !== null
    ? readerDay(link.lastSyncedAt)
    : null;
}

export interface WaitingRowsUpdate {
  userId: string;
  bankAccountId: string;
  /** What waited before this write (`loadWaitingRows`, under the same lock). */
  before: ReadonlyMap<string, WaitingRow>;
  /** Every row the write planned. */
  planned: readonly PlannedBankRow[];
  /** The planned rows this write left without a decision. */
  undecided: readonly PlannedBankRow[];
  /**
   * The dates the person confirmed a preview of; null for a write nobody
   * confirmed. A waiting row dated inside them that the preview did not list
   * stops waiting, which it would otherwise do for ever with nothing to decide.
   * One dated outside them was not asked about, so it waits on.
   */
  confirmedWindow: DateWindow | null;
  /**
   * When the preview's data was downloaded, for a provider whose downloads are
   * stored; null for one read just now. A row that began to wait after that is
   * not in the data because the data is older, so it waits on.
   */
  fetchedAt: Date | null;
}

/**
 * Store the rows still undecided after a write, forget the decided ones
 * (imported, merged, kept, replaced or added to the exceptions), and answer how
 * many wait now. A row that waited before keeps its `created_at` and
 * takes the date the bank gives it now: a SimpleFIN key has no date in it, so
 * the bank can move the date of a row under the same key.
 */
export async function updateWaitingRows(
  m: EntityManager,
  update: WaitingRowsUpdate,
): Promise<number> {
  const { userId, bankAccountId, before, undecided } = update;
  const { confirmedWindow, fetchedAt } = update;
  const planned = new Set(update.planned.map((row) => row.externalKey));
  const waiting = new Set(undecided.map((row) => row.externalKey));

  const decided = [...before.keys()].filter(
    (key) => planned.has(key) && !waiting.has(key),
  );
  if (decided.length > 0) {
    await m.query(
      `DELETE FROM bank_sync_waiting_rows
        WHERE bank_account_id = $1
          AND user_id = $2
          AND external_key = ANY($3::varchar[])`,
      [bankAccountId, userId, decided],
    );
  }

  const missing = [...before].filter(
    ([key, row]) => row.listed && !planned.has(key),
  );
  const unlisted =
    confirmedWindow === null
      ? []
      : missing
          .filter(
            ([, { bookingDate, since }]) =>
              bookingDate >= confirmedWindow.dateFrom &&
              bookingDate <= confirmedWindow.dateTo &&
              (fetchedAt === null || since <= fetchedAt),
          )
          .map(([key]) => key);
  if (unlisted.length > 0) {
    await m.query(
      `UPDATE bank_sync_waiting_rows
          SET unlisted_at = CURRENT_TIMESTAMP
        WHERE bank_account_id = $1
          AND user_id = $2
          AND external_key = ANY($3::varchar[])`,
      [bankAccountId, userId, unlisted],
    );
  }

  const changed = undecided.filter((row) => {
    const stored = before.get(row.externalKey);
    return (
      stored === undefined ||
      !stored.listed ||
      stored.bookingDate !== row.transactionDate
    );
  });
  if (changed.length > 0) {
    await m.query(
      `INSERT INTO bank_sync_waiting_rows
         (user_id, bank_account_id, external_key, booking_date)
       SELECT $1, $2, t.external_key, t.booking_date
         FROM unnest($3::varchar[], $4::date[]) AS t(external_key, booking_date)
       ON CONFLICT (bank_account_id, external_key)
       DO UPDATE SET unlisted_at = NULL, booking_date = EXCLUDED.booking_date`,
      [
        userId,
        bankAccountId,
        changed.map((row) => row.externalKey),
        changed.map((row) => row.transactionDate),
      ],
    );
  }
  return waiting.size + missing.length - unlisted.length;
}

/** Forget every undecided row: the account was linked anew (`linkAccount`). */
export async function clearWaitingRows(
  m: EntityManager,
  userId: string,
  bankAccountId: string,
): Promise<void> {
  await m.query(
    `DELETE FROM bank_sync_waiting_rows
      WHERE bank_account_id = $1 AND user_id = $2`,
    [bankAccountId, userId],
  );
}
