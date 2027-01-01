import type { EntityManager } from "typeorm";
import { closeBankMatchRequests } from "../ai-review/bank-match-requests";
import { todayYMD } from "../common/date-utils";
import { returnedRows } from "../common/db/query-result";
import { oldestRereadDate } from "./bank-sync-window";

/**
 * The bank rows that wait for a decision
 * (docs/specs/bank-sync-assistant-matches.md section 2), kept so an assistant
 * can be asked about them without a download. Every function takes the caller's
 * manager and is called under the bank account's row lock, which is what
 * serializes the writers: a sync's write, a preview's store, a link change, a
 * decision and an undo.
 */

/** A bank row as it is stored while it waits. */
export interface WaitingBankRow {
  externalKey: string;
  /** `YYYY-MM-DD`. */
  transactionDate: string;
  /** Signed, in the account's currency. */
  amount: number;
  payeeText: string | null;
  description: string | null;
  referenceNumber: string | null;
}

/** A stored waiting row, as the decisions read it. */
export interface StoredWaitingRow extends WaitingBankRow {
  id: string;
  bankAccountId: string;
  accountId: string;
  currencyCode: string;
}

/** Which bank account's rows, and the account they belong to. */
export interface WaitingRowsOwner {
  userId: string;
  bankAccountId: string;
  /** The Monize account the bank account is linked to. */
  accountId: string;
  /** The account's own currency, which every planned row is in. */
  currencyCode: string;
}

/** What a read of the bank covered: the dates, both ends included. */
export interface WaitingRowsWindow {
  dateFrom: string;
  dateTo: string;
  /**
   * The first date a missing row says something about; `dateFrom` when absent.
   * A row of the first day read may have moved to the day before it, in another
   * time zone, unless nothing before that day is wanted (the cut-off).
   */
  missingFrom?: string;
  /**
   * Where the read would have started had no row been waiting; absent when it
   * did start there. Once no row waits, no read covers a date before this one.
   */
  usualFrom?: string;
  /**
   * When the bank was asked, where a stored download answered: a row stored
   * after that is not missing from the read, it was not there yet.
   */
  fetchedAt?: string;
}

/**
 * Whether a row nobody decided has to be stored although it looks like nothing:
 * only the rows that wait bring its date into the next read.
 */
export function needsWaitingRow(
  window: WaitingRowsWindow,
  transactionDate: string,
): boolean {
  return window.usualFrom !== undefined && transactionDate < window.usualFrom;
}

/**
 * Delete waiting rows, closing the open proposals about them first (the delete
 * clears a proposal's reference, so afterwards they could not be found).
 */
export async function removeWaitingRows(
  m: EntityManager,
  userId: string,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  await closeBankMatchRequests(m, userId, ids);
  await m.query(
    `DELETE FROM bank_sync_waiting_rows
      WHERE user_id = $1 AND id = ANY($2::uuid[])`,
    [userId, [...ids]],
  );
}

/** Delete every waiting row of these bank accounts: their link changed, or they are about to be deleted. */
export async function clearWaitingRows(
  m: EntityManager,
  userId: string,
  bankAccountIds: readonly string[],
): Promise<void> {
  if (bankAccountIds.length === 0) return;
  const rows = returnedRows<{ id: string }>(
    await m.query(
      `SELECT id FROM bank_sync_waiting_rows
        WHERE user_id = $1 AND bank_account_id = ANY($2::uuid[])`,
      [userId, [...bankAccountIds]],
    ),
  );
  await removeWaitingRows(
    m,
    userId,
    rows.map((row) => row.id),
  );
}

/** Store one waiting row, or refresh the one that already waits under its key (it keeps its id). */
export async function insertWaitingRow(
  m: EntityManager,
  owner: WaitingRowsOwner,
  row: WaitingBankRow,
): Promise<void> {
  await m.query(
    `INSERT INTO bank_sync_waiting_rows
       (user_id, bank_account_id, account_id, external_key, transaction_date,
        amount, currency_code, payee_text, description, reference_number)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (account_id, external_key) DO UPDATE
        SET bank_account_id = EXCLUDED.bank_account_id,
            transaction_date = EXCLUDED.transaction_date,
            amount = EXCLUDED.amount,
            currency_code = EXCLUDED.currency_code,
            payee_text = EXCLUDED.payee_text,
            description = EXCLUDED.description,
            reference_number = EXCLUDED.reference_number`,
    [
      owner.userId,
      owner.bankAccountId,
      owner.accountId,
      row.externalKey,
      row.transactionDate,
      row.amount,
      owner.currencyCode,
      row.payeeText,
      row.description,
      row.referenceNumber,
    ],
  );
}

/**
 * Make the waiting rows of a bank account what one read of the bank found: the
 * undecided `rows` wait (possible duplicates, and the new ones of
 * `needsWaitingRow`), and a stored row goes when the ledger
 * holds its key by now, or when it lies inside the window the read covered and
 * was not found again. A row outside the window is not evidence of anything and
 * stays, unless it is older than any later read goes back (`oldestRereadDate`):
 * no preview could offer it, and it would hold the account back for ever. `rows` whose key the ledger holds are skipped, so a preview that
 * raced a sync cannot bring a decided row back.
 *
 * `foundKeys` are every row the read found, whatever it made of them. One that
 * waits by now goes on waiting: it was undone while the read was judged, or it
 * looks like nothing any more and is offered as new, and only the waiting row
 * keeps it inside the next read.
 *
 * Answers how many rows of the bank account wait afterwards.
 */
export async function storeWaitingRows(
  m: EntityManager,
  owner: WaitingRowsOwner,
  window: WaitingRowsWindow,
  rows: readonly WaitingBankRow[],
  foundKeys: readonly string[],
): Promise<number> {
  const claimed = new Set(
    rows.length === 0
      ? []
      : returnedRows<{ external_key: string }>(
          await m.query(
            `SELECT external_key FROM bank_sync_imported_transactions
              WHERE user_id = $1 AND account_id = $2
                AND external_key = ANY($3::varchar[])`,
            [owner.userId, owner.accountId, rows.map((row) => row.externalKey)],
          ),
        ).map((row) => row.external_key),
  );
  const waiting = rows.filter((row) => !claimed.has(row.externalKey));
  const gone = returnedRows<{ id: string }>(
    await m.query(
      `SELECT w.id
         FROM bank_sync_waiting_rows w
        WHERE w.user_id = $1
          AND w.bank_account_id = $2
          AND (EXISTS (SELECT 1 FROM bank_sync_imported_transactions b
                        WHERE b.account_id = w.account_id
                          AND b.external_key = w.external_key)
               OR w.transaction_date < LEAST($8::date, $6::date)
               OR (w.transaction_date BETWEEN $3::date AND $4::date
                   AND w.external_key <> ALL($5::varchar[])
                   AND ($7::timestamptz IS NULL OR w.created_at <= $7)))`,
      [
        owner.userId,
        owner.bankAccountId,
        window.missingFrom ?? window.dateFrom,
        window.dateTo,
        [...waiting.map((row) => row.externalKey), ...foundKeys],
        oldestRereadDate(todayYMD()),
        window.fetchedAt ?? null,
        window.dateFrom,
      ],
    ),
  );
  await removeWaitingRows(
    m,
    owner.userId,
    gone.map((row) => row.id),
  );
  for (const row of waiting) await insertWaitingRow(m, owner, row);
  const [left] = returnedRows<{ waiting: number }>(
    await m.query(
      `SELECT COUNT(*)::int AS waiting FROM bank_sync_waiting_rows
        WHERE user_id = $1 AND bank_account_id = $2`,
      [owner.userId, owner.bankAccountId],
    ),
  );
  return Number(left?.waiting ?? 0);
}

/** The date of the oldest row of a bank account that waits and that a read can still go back to. */
export async function oldestWaitingDate(
  m: EntityManager,
  userId: string,
  bankAccountId: string,
): Promise<string | null> {
  const [row] = returnedRows<{ oldest: string | null }>(
    await m.query(
      `SELECT TO_CHAR(MIN(transaction_date), 'YYYY-MM-DD') AS oldest
         FROM bank_sync_waiting_rows
        WHERE user_id = $1 AND bank_account_id = $2
          AND transaction_date >= $3::date`,
      [userId, bankAccountId, oldestRereadDate(todayYMD())],
    ),
  );
  return row?.oldest ?? null;
}

/** The waiting rows of these Monize accounts (every account of the user without `accountIds`), by date. */
export async function loadWaitingRows(
  m: EntityManager,
  userId: string,
  accountIds?: readonly string[],
): Promise<StoredWaitingRow[]> {
  const rows = returnedRows<{
    id: string;
    bank_account_id: string;
    account_id: string;
    external_key: string;
    transaction_date: string;
    amount: string;
    currency_code: string;
    payee_text: string | null;
    description: string | null;
    reference_number: string | null;
  }>(
    await m.query(
      `SELECT id, bank_account_id, account_id, external_key,
              TO_CHAR(transaction_date, 'YYYY-MM-DD') AS transaction_date,
              amount::text AS amount, currency_code, payee_text, description,
              reference_number
         FROM bank_sync_waiting_rows
        WHERE user_id = $1
          AND ($2::uuid[] IS NULL OR account_id = ANY($2::uuid[]))
        ORDER BY transaction_date, external_key`,
      [userId, accountIds === undefined ? null : [...accountIds]],
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    bankAccountId: row.bank_account_id,
    accountId: row.account_id,
    externalKey: row.external_key,
    transactionDate: row.transaction_date,
    amount: Number(row.amount),
    currencyCode: row.currency_code,
    payeeText: row.payee_text,
    description: row.description,
    referenceNumber: row.reference_number,
  }));
}
