import type { EntityManager } from "typeorm";
import type { AccountType } from "../accounts/entities/account.entity";
import { closeBankMatchRequests } from "../ai-review/bank-match-requests";
import { returnedRows } from "../common/db/query-result";
import { readerDay, type DateWindow } from "./bank-sync-window";
import type { PlannedBankRow } from "./bank-transaction-planner";
import type { BankSyncAccount } from "./entities/bank-sync-account.entity";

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
   * (`unlisted_at`). It no longer counts as waiting, but it is still not
   * imported unasked if the bank lists it again.
   */
  listed: boolean;
  /** The stored booking date, `YYYY-MM-DD`. */
  bookingDate: string;
  /** When its wait began: when it was left undecided, or listed again since. */
  since: Date;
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
  /** That account's type, which the duplicate window depends on. */
  accountType: AccountType;
  currencyCode: string;
}

export interface WaitingRowsOwner {
  userId: string;
  bankAccountId: string;
  /** The linked account's currency, which every planned row is in. */
  currencyCode: string;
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
        since: row.created_at,
      },
    ]),
  );
}

/** A row that waits, as a review reads back to it and shows it. */
export interface ReviewRow {
  externalKey: string;
  /** The stored booking date, `YYYY-MM-DD`. */
  bookingDate: string;
  /** When its wait began (`WaitingRow.since`). */
  since: Date;
  /** What the bank said about it; null for a row stored before that was kept. */
  content: (WaitingBankRow & { currencyCode: string }) | null;
}

/**
 * The account's rows that wait, oldest first. A preview and its confirmation read
 * back to their dates (`bankReadFor`), and show one that a stored download is too
 * short to hold from its content. A row the bank stopped listing (`unlisted_at`)
 * is not looked for.
 */
export async function loadReviewRows(
  m: EntityManager,
  userId: string,
  bankAccountId: string,
): Promise<ReviewRow[]> {
  const rows = returnedRows<{
    external_key: string;
    booking_date: string;
    created_at: Date;
    amount: string | null;
    currency_code: string | null;
    payee_text: string | null;
    description: string | null;
    reference_number: string | null;
  }>(
    await m.query(
      `SELECT w.external_key, w.created_at, w.amount::text AS amount,
              TO_CHAR(w.booking_date, 'YYYY-MM-DD') AS booking_date,
              w.currency_code, w.payee_text, w.description, w.reference_number
         FROM bank_sync_waiting_rows w
        WHERE w.bank_account_id = $1 AND w.user_id = $2
          AND w.unlisted_at IS NULL
        ORDER BY w.booking_date, w.external_key`,
      [bankAccountId, userId],
    ),
  );
  return rows.map((row) => ({
    externalKey: row.external_key,
    bookingDate: row.booking_date,
    since: row.created_at,
    content:
      row.amount === null || row.currency_code === null
        ? null
        : {
            externalKey: row.external_key,
            transactionDate: row.booking_date,
            amount: Number(row.amount),
            currencyCode: row.currency_code,
            payeeText: row.payee_text,
            description: row.description,
            referenceNumber: row.reference_number,
          },
  }));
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

/**
 * Store rows as waiting. One that waited before keeps its id, so a proposal about
 * it stands, and its `created_at`, except that the wait of a row the bank lists
 * again (`unlisted_at`) begins anew: data downloaded while it was unlisted cannot
 * end it. Either takes what the bank says now: a SimpleFIN key has no date in it,
 * so the bank can move the date of a row under the same key.
 */
export async function upsertWaitingRows(
  m: EntityManager,
  owner: WaitingRowsOwner,
  rows: readonly WaitingBankRow[],
): Promise<void> {
  if (rows.length === 0) return;
  await m.query(
    `INSERT INTO bank_sync_waiting_rows
       (user_id, bank_account_id, currency_code, external_key, booking_date,
        amount, payee_text, description, reference_number)
     SELECT $1, $2, $3, t.external_key, t.booking_date, t.amount, t.payee_text,
            t.description, t.reference_number
       FROM unnest($4::varchar[], $5::date[], $6::numeric[], $7::text[],
                   $8::text[], $9::varchar[])
         AS t(external_key, booking_date, amount, payee_text, description,
              reference_number)
     ON CONFLICT (bank_account_id, external_key)
     DO UPDATE SET created_at = CASE
                     WHEN bank_sync_waiting_rows.unlisted_at IS NULL
                       THEN bank_sync_waiting_rows.created_at
                     ELSE CURRENT_TIMESTAMP
                   END,
                   unlisted_at = NULL,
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
  /**
   * The dates the person confirmed a preview of; null for a write nobody
   * confirmed. A waiting row dated inside them that the preview did not list
   * stops waiting, which it would otherwise do for ever with nothing to decide.
   * One dated outside them was not asked about, so it waits on.
   */
  confirmedWindow: DateWindow | null;
  /**
   * When the preview's data was downloaded, for a stored download; null for data
   * read just now. A row that began to wait after that is not in the data
   * because the data is older, so it waits on.
   */
  fetchedAt: Date | null;
}

/**
 * The rows that wait and a read does not hold: `missing`, and of those
 * `unlisted`, the ones whose wait the confirmation of that read ends. A preview
 * says how many there are of each before the write acts on the same answer.
 */
export function waitingRowsAbsent({
  before,
  planned,
  confirmedWindow,
  fetchedAt,
}: Pick<WaitingRowsUpdate, "before" | "confirmedWindow" | "fetchedAt"> & {
  /** The external keys the read holds. */
  planned: ReadonlySet<string>;
}): { missing: WaitingRow[]; unlisted: WaitingRow[] } {
  const missing = [...before]
    .filter(([key, row]) => row.listed && !planned.has(key))
    .map(([, row]) => row);
  const unlisted =
    confirmedWindow === null
      ? []
      : missing.filter(
          ({ bookingDate, since }) =>
            (fetchedAt === null || since <= fetchedAt) &&
            bookingDate >= confirmedWindow.dateFrom &&
            bookingDate <= confirmedWindow.dateTo,
        );
  return { missing, unlisted };
}

/**
 * Store the rows still undecided after a write, forget the decided ones
 * (imported, merged, kept, replaced or added to the exceptions), and answer how
 * many wait now.
 */
export async function updateWaitingRows(
  m: EntityManager,
  update: WaitingRowsUpdate,
): Promise<number> {
  const { userId, bankAccountId, before, undecided } = update;
  const planned = new Set(update.planned.map((row) => row.externalKey));
  const waiting = new Set(undecided.map((row) => row.externalKey));

  await removeWaitingRows(
    m,
    userId,
    [...before]
      .filter(([key]) => planned.has(key) && !waiting.has(key))
      .map(([, row]) => row.id),
  );

  const absent = waitingRowsAbsent({ ...update, planned });
  const unlisted = absent.unlisted.map(({ id }) => id);
  if (unlisted.length > 0) {
    // There is nothing on screen to decide, so nothing to propose about either.
    await closeBankMatchRequests(m, userId, unlisted);
    await m.query(
      `UPDATE bank_sync_waiting_rows
          SET unlisted_at = CURRENT_TIMESTAMP
        WHERE bank_account_id = $1
          AND user_id = $2
          AND id = ANY($3::uuid[])`,
      [bankAccountId, userId, unlisted],
    );
  }

  await upsertWaitingRows(m, update, undecided);
  return waiting.size + absent.missing.length - unlisted.length;
}

/** What a preview leaves waiting, and what its confirmation would read. */
export interface PreviewedRowsRule {
  /** Whether a row that did not wait yet is stored as waiting. */
  holds: (row: PreviewedRow) => boolean;
  /** The dates a confirmation reads when rows with these booking dates wait, oldest first. */
  windowFor: (waitingDates: readonly string[]) => DateWindow;
}

/** A row a preview offers for a decision. */
export type PreviewedRow = WaitingBankRow & { possibleDuplicate: boolean };

/**
 * Keep what a preview found about rows that wait, and the new rows it has to hold
 * (`holds`). Nothing is forgotten here: only a confirmed preview or a decision
 * ends a wait. A row whose key the ledger holds by now is skipped, so a preview
 * that raced a sync or an approval cannot bring a decided row back.
 *
 * Nor is anything stored that would change which dates the next read covers
 * (`windowFor`): the confirmation of this preview has to read what it read. Such
 * a row is stored by that confirmation, if it is left undecided.
 */
export async function storePreviewedRows(
  m: EntityManager,
  owner: WaitingRowsOwner & { accountId: string },
  rows: readonly PreviewedRow[],
  { holds, windowFor }: PreviewedRowsRule,
): Promise<void> {
  const { userId, bankAccountId, accountId } = owner;
  const before = await loadWaitingRows(m, userId, bankAccountId);
  const listedDates = new Map(
    [...before]
      .filter(([, row]) => row.listed)
      .map(([key, row]) => [key, row.bookingDate]),
  );
  const windowOf = (dates: ReadonlyMap<string, string>) =>
    windowFor([...dates.values()].sort());
  const window = windowOf(listedDates);
  const found: PreviewedRow[] = [];
  for (const row of rows) {
    if (!before.has(row.externalKey) && !holds(row)) continue;
    const dates = new Map(listedDates).set(
      row.externalKey,
      row.transactionDate,
    );
    const after = windowOf(dates);
    if (after.dateFrom !== window.dateFrom || after.dateTo !== window.dateTo) {
      continue;
    }
    listedDates.set(row.externalKey, row.transactionDate);
    found.push(row);
  }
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

/** Set `waiting_row_count` to the rows that wait now. */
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
    account_type: AccountType;
    external_key: string;
    booking_date: string;
    amount: string;
    currency_code: string;
    payee_text: string | null;
    description: string | null;
    reference_number: string | null;
  }>(
    await m.query(
      `SELECT w.id, w.bank_account_id, b.account_id, a.account_type,
              w.external_key,
              TO_CHAR(w.booking_date, 'YYYY-MM-DD') AS booking_date,
              w.amount::text AS amount, w.currency_code, w.payee_text,
              w.description, w.reference_number
         FROM bank_sync_waiting_rows w
         JOIN bank_sync_accounts b ON b.id = w.bank_account_id
         JOIN accounts a ON a.id = b.account_id AND a.user_id = $1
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
    accountType: row.account_type,
    externalKey: row.external_key,
    transactionDate: row.booking_date,
    amount: Number(row.amount),
    currencyCode: row.currency_code,
    payeeText: row.payee_text,
    description: row.description,
    referenceNumber: row.reference_number,
  }));
}
