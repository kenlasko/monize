import type { EntityManager } from "typeorm";
import { closeBankMatchRequests } from "../ai-review/bank-match-requests";
import { todayYMD } from "../common/date-utils";
import { returnedRows } from "../common/db/query-result";
import { oldestRereadDate } from "./bank-sync-window";
import type { PlannedBankRow } from "./bank-transaction-planner";

/**
 * The rows of a bank account waiting for the person to decide
 * (docs/specs/bank-sync.md section 7b, INV-BANKSYNC-005): the one place that
 * reads and writes `bank_sync_waiting_rows`. Every function that writes runs in
 * the caller's transaction, which holds the `bank_sync_accounts` row lock, so
 * the rows and `bank_sync_accounts.waiting_row_count` cannot drift apart.
 *
 * A row also keeps what the bank said about it, so an assistant can be asked
 * about the rows that wait without a download
 * (docs/specs/bank-sync-assistant-matches.md section 2).
 */
export interface WaitingRow {
  id: string;
  /**
   * False once the person confirmed a preview the bank did not list the row in
   * (`unlisted_at`). It no longer holds the account, but it is still not
   * imported unasked if the bank lists it again.
   */
  listed: boolean;
  /** The stored booking date, `YYYY-MM-DD`. */
  bookingDate: string;
  /** When it first waited. */
  createdAt: Date;
}

/** What is stored about a bank row while it waits. */
export type WaitingBankRow = Pick<
  PlannedBankRow,
  | "externalKey"
  | "transactionDate"
  | "amount"
  | "payeeText"
  | "description"
  | "referenceNumber"
>;

/** A waiting row with its content, as the assistant's proposals and decisions read it. */
export interface StoredWaitingRow extends WaitingBankRow {
  id: string;
  bankAccountId: string;
  /** The Monize account the bank account is linked to. */
  accountId: string;
  currencyCode: string;
}

export interface WaitingRowsOwner {
  userId: string;
  bankAccountId: string;
  /** The linked account's currency, which every planned row is in. */
  currencyCode: string;
}

/** What a read of the bank covered: the dates, both ends included. */
export interface WaitingRowsWindow {
  dateFrom: string;
  dateTo: string;
  /**
   * When the bank was asked, where a stored download answered: a row that began
   * to wait after that is not missing from the read, it was not there yet.
   */
  fetchedAt?: string;
}

/** The account's undecided rows, by external key. */
export async function loadWaitingRows(
  m: EntityManager,
  userId: string,
  bankAccountId: string,
): Promise<Map<string, WaitingRow>> {
  const rows = returnedRows<{
    id: string;
    external_key: string;
    listed: boolean;
    booking_date: string;
    created_at: Date;
  }>(
    await m.query(
      `SELECT w.external_key, w.id, (w.unlisted_at IS NULL) AS listed,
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
        id: row.id,
        listed: row.listed,
        bookingDate: row.booking_date,
        createdAt: row.created_at,
      },
    ]),
  );
}

/**
 * Store rows as waiting, or with `listed` false as rows that no longer hold the
 * account but are still not imported unasked. One that waited before keeps its id, so a proposal
 * about it stands, and its `created_at`, and takes what the bank says now: a
 * SimpleFIN key has no date in it, so the bank can move the date of a row under
 * the same key.
 */
export async function upsertWaitingRows(
  m: EntityManager,
  owner: WaitingRowsOwner,
  rows: readonly WaitingBankRow[],
  listed = true,
): Promise<void> {
  if (rows.length === 0) return;
  await m.query(
    `INSERT INTO bank_sync_waiting_rows
       (user_id, bank_account_id, currency_code, external_key, booking_date,
        amount, payee_text, description, reference_number, unlisted_at)
     SELECT $1, $2, $3, t.external_key, t.booking_date, t.amount, t.payee_text,
            t.description, t.reference_number,
            CASE WHEN $10::boolean THEN NULL ELSE CURRENT_TIMESTAMP END
       FROM unnest($4::varchar[], $5::date[], $6::numeric[], $7::text[],
                   $8::text[], $9::varchar[])
         AS t(external_key, booking_date, amount, payee_text, description,
              reference_number)
     ON CONFLICT (bank_account_id, external_key)
     DO UPDATE SET unlisted_at = EXCLUDED.unlisted_at,
                   booking_date = EXCLUDED.booking_date,
                   amount = EXCLUDED.amount,
                   currency_code = EXCLUDED.currency_code,
                   payee_text = EXCLUDED.payee_text,
                   description = EXCLUDED.description,
                   reference_number = EXCLUDED.reference_number`,
    [
      owner.userId,
      owner.bankAccountId,
      owner.currencyCode,
      rows.map((row) => row.externalKey),
      rows.map((row) => row.transactionDate),
      rows.map((row) => row.amount),
      rows.map((row) => row.payeeText),
      rows.map((row) => row.description),
      rows.map((row) => row.referenceNumber),
      listed,
    ],
  );
}

/**
 * Forget rows that were decided. The open proposals about them are closed
 * first: the delete clears a proposal's reference, so afterwards they could not
 * be found.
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

export interface WaitingRowsUpdate extends WaitingRowsOwner {
  /** What waited before this write (`loadWaitingRows`, under the same lock). */
  before: ReadonlyMap<string, WaitingRow>;
  /** Every row the write planned. */
  planned: readonly PlannedBankRow[];
  /** The planned rows this write left without a decision. */
  undecided: readonly PlannedBankRow[];
  /** The dates the bank was asked for. */
  window: WaitingRowsWindow;
  /**
   * Whether the person confirmed this write's rows from a preview. A waiting
   * row that preview did not list stops holding the account, which would
   * otherwise wait for ever with nothing to decide.
   */
  confirmed: boolean;
}

/**
 * Whether a read that did not find this row says the bank no longer lists it.
 * A row outside the dates read was not asked for: it was released by an undo
 * while the bank was being read, and the next read goes back to it
 * (`windowIncluding`). One older than any read goes back is never found again.
 */
function isGone(row: WaitingRow, window: WaitingRowsWindow): boolean {
  const { bookingDate } = row;
  if (bookingDate < window.dateFrom) {
    return bookingDate < oldestRereadDate(todayYMD());
  }
  return (
    bookingDate <= window.dateTo &&
    (window.fetchedAt === undefined ||
      row.createdAt <= new Date(window.fetchedAt))
  );
}

export interface WaitingRowsLeft {
  /** How many rows hold the account: its `waiting_row_count`. */
  count: number;
  /**
   * Whether one of them keeps the window where it is. One dated after the dates
   * read does not: an undo released it while an older part of the history was
   * being read, and only a window that moves forward reaches it.
   */
  holdsWindow: boolean;
}

/**
 * Store the rows still undecided after a write, forget the decided ones
 * (imported, merged, kept, replaced or added to the exceptions), and answer
 * what is left waiting.
 */
export async function updateWaitingRows(
  m: EntityManager,
  update: WaitingRowsUpdate,
): Promise<WaitingRowsLeft> {
  const { userId, bankAccountId, before, undecided, confirmed } = update;
  const planned = new Set(update.planned.map((row) => row.externalKey));
  const waiting = new Set(undecided.map((row) => row.externalKey));

  await removeWaitingRows(
    m,
    userId,
    [...before]
      .filter(([key]) => planned.has(key) && !waiting.has(key))
      .map(([, row]) => row.id),
  );

  const missing = [...before]
    .filter(([key, row]) => row.listed && !planned.has(key))
    .map(([, row]) => row);
  const isLeft = (row: WaitingRow) => !confirmed || !isGone(row, update.window);
  const left = missing.filter(isLeft);
  const gone = missing.filter((row) => !isLeft(row)).map(({ id }) => id);
  if (gone.length > 0) {
    // There is nothing on screen to decide, so nothing to propose about either.
    await closeBankMatchRequests(m, userId, gone);
    await m.query(
      `UPDATE bank_sync_waiting_rows
          SET unlisted_at = CURRENT_TIMESTAMP
        WHERE bank_account_id = $1
          AND user_id = $2
          AND id = ANY($3::uuid[])`,
      [bankAccountId, userId, gone],
    );
  }

  await upsertWaitingRows(m, update, undecided);
  return {
    count: waiting.size + left.length,
    holdsWindow:
      waiting.size > 0 ||
      left.some((row) => row.bookingDate <= update.window.dateTo),
  };
}

/**
 * Keep what a preview found about rows that wait, and the possible duplicates
 * it found, which no sync imports unasked either. Nothing is forgotten here:
 * only a confirmed preview or a decision ends a wait. A row whose key the
 * ledger holds by now is skipped, so a preview that raced a sync or an approval
 * cannot bring a decided row back.
 *
 * Nor is anything stored that would change which dates the next read covers
 * (`widens`): the confirmation of this preview has to read what it read. Such a
 * row is stored by that confirmation, if it is left undecided.
 */
export async function storePreviewedRows(
  m: EntityManager,
  owner: WaitingRowsOwner & { accountId: string },
  rows: readonly (WaitingBankRow & { possibleDuplicate: boolean })[],
  widens: (date: string) => boolean,
): Promise<void> {
  const { userId, bankAccountId, accountId } = owner;
  const before = await loadWaitingRows(m, userId, bankAccountId);
  const found = rows.filter((row) => {
    const stored = before.get(row.externalKey);
    if (stored?.listed && stored.bookingDate === row.transactionDate) {
      return true;
    }
    return (
      (stored !== undefined || row.possibleDuplicate) &&
      !widens(row.transactionDate) &&
      !(stored?.listed && widens(stored.bookingDate))
    );
  });
  if (found.length === 0) return;
  const claimed = new Set(
    returnedRows<{ external_key: string }>(
      await m.query(
        `SELECT external_key FROM bank_sync_imported_transactions
          WHERE user_id = $1 AND account_id = $2
            AND external_key = ANY($3::varchar[])`,
        [userId, accountId, found.map((row) => row.externalKey)],
      ),
    ).map((row) => row.external_key),
  );
  await upsertWaitingRows(
    m,
    owner,
    found.filter((row) => !claimed.has(row.externalKey)),
  );
  await recountWaitingRows(m, userId, bankAccountId);
}

/** Set `waiting_row_count` to the rows that hold the account now. */
export async function recountWaitingRows(
  m: EntityManager,
  userId: string,
  bankAccountId: string,
): Promise<void> {
  await m.query(
    `UPDATE bank_sync_accounts b
        SET waiting_row_count =
              (SELECT COUNT(*)::int FROM bank_sync_waiting_rows w
                WHERE w.bank_account_id = b.id AND w.unlisted_at IS NULL)
      WHERE b.id = $1 AND b.user_id = $2`,
    [bankAccountId, userId],
  );
}

/**
 * Forget every undecided row of these bank accounts, and close the proposals
 * about them: they were linked anew (`linkAccount`) or are about to be deleted.
 */
export async function clearWaitingRows(
  m: EntityManager,
  userId: string,
  bankAccountIds: readonly string[],
): Promise<void> {
  for (const bankAccountId of bankAccountIds) {
    const rows = await loadWaitingRows(m, userId, bankAccountId);
    await closeBankMatchRequests(
      m,
      userId,
      [...rows.values()].map(({ id }) => id),
    );
    await m.query(
      `DELETE FROM bank_sync_waiting_rows
        WHERE bank_account_id = $1 AND user_id = $2`,
      [bankAccountId, userId],
    );
  }
}

/** The date of the oldest row that holds a bank account and that a read can still go back to. */
export async function oldestWaitingDate(
  m: EntityManager,
  userId: string,
  bankAccountId: string,
): Promise<string | null> {
  const [row] = returnedRows<{ oldest: string | null }>(
    await m.query(
      `SELECT TO_CHAR(MIN(booking_date), 'YYYY-MM-DD') AS oldest
         FROM bank_sync_waiting_rows
        WHERE user_id = $1 AND bank_account_id = $2
          AND unlisted_at IS NULL
          AND booking_date >= $3::date`,
      [userId, bankAccountId, oldestRereadDate(todayYMD())],
    ),
  );
  return row?.oldest ?? null;
}

/**
 * The rows waiting for a decision in the bank account linked to this Monize
 * account, by date. One stored before its content was kept is left out until
 * the next preview fills it in.
 */
export async function loadStoredWaitingRows(
  m: EntityManager,
  userId: string,
  accountId: string,
): Promise<StoredWaitingRow[]> {
  const rows = returnedRows<{
    id: string;
    bank_account_id: string;
    account_id: string;
    external_key: string;
    booking_date: string;
    amount: string;
    currency_code: string;
    payee_text: string | null;
    description: string | null;
    reference_number: string | null;
  }>(
    await m.query(
      `SELECT w.id, w.bank_account_id, b.account_id, w.external_key,
              TO_CHAR(w.booking_date, 'YYYY-MM-DD') AS booking_date,
              w.amount::text AS amount, w.currency_code, w.payee_text,
              w.description, w.reference_number
         FROM bank_sync_waiting_rows w
         JOIN bank_sync_accounts b ON b.id = w.bank_account_id
        WHERE w.user_id = $1
          AND b.user_id = $1
          AND b.account_id = $2
          AND w.unlisted_at IS NULL
          AND w.amount IS NOT NULL
        ORDER BY w.booking_date, w.external_key`,
      [userId, accountId],
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    bankAccountId: row.bank_account_id,
    accountId: row.account_id,
    externalKey: row.external_key,
    transactionDate: row.booking_date,
    amount: Number(row.amount),
    currencyCode: row.currency_code,
    payeeText: row.payee_text,
    description: row.description,
    referenceNumber: row.reference_number,
  }));
}
