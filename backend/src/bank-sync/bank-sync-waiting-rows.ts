import type { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import type { PlannedBankRow } from "./bank-transaction-planner";

/**
 * The rows of a bank account waiting for the person to decide
 * (docs/specs/bank-sync.md section 7b, INV-BANKSYNC-005): the one place that
 * reads and writes `bank_sync_waiting_rows`. Every function runs in the
 * caller's transaction, which holds the `bank_sync_accounts` row lock, so the
 * rows and `bank_sync_accounts.waiting_row_count` cannot drift apart.
 */
export async function loadWaitingKeys(
  m: EntityManager,
  userId: string,
  bankAccountId: string,
): Promise<Set<string>> {
  const rows = returnedRows<{ external_key: string }>(
    await m.query(
      `SELECT w.external_key FROM bank_sync_waiting_rows w
        WHERE w.bank_account_id = $1 AND w.user_id = $2`,
      [bankAccountId, userId],
    ),
  );
  return new Set(rows.map((row) => row.external_key));
}

export interface WaitingRowsUpdate {
  userId: string;
  bankAccountId: string;
  /** What waited before this write (`loadWaitingKeys`, under the same lock). */
  before: ReadonlySet<string>;
  /** Every row the write planned. */
  planned: readonly PlannedBankRow[];
  /** The planned rows this write left without a decision. */
  undecided: readonly PlannedBankRow[];
  /**
   * Whether the person confirmed this write's rows from a preview. A waiting
   * row the bank no longer lists then stops waiting: it was not there to
   * decide about, and it would hold the account for ever. A write nobody
   * confirmed keeps it, because one short answer from the bank is not a
   * decision.
   */
  confirmed: boolean;
}

/**
 * Make the waiting rows exactly those still undecided after a write, and answer
 * how many there are. A row stops waiting once it was imported, merged, kept,
 * replaced or added to the exceptions; one that waited before keeps its
 * `created_at`.
 */
export async function updateWaitingRows(
  m: EntityManager,
  update: WaitingRowsUpdate,
): Promise<number> {
  const { userId, bankAccountId, before, undecided } = update;
  const planned = new Set(update.planned.map((row) => row.externalKey));
  const waiting = new Set([
    ...undecided.map((row) => row.externalKey),
    ...(update.confirmed ? [] : [...before].filter((key) => !planned.has(key))),
  ]);

  const settled = [...before].filter((key) => !waiting.has(key));
  if (settled.length > 0) {
    await m.query(
      `DELETE FROM bank_sync_waiting_rows
        WHERE bank_account_id = $1
          AND user_id = $2
          AND external_key = ANY($3::varchar[])`,
      [bankAccountId, userId, settled],
    );
  }
  const added = undecided.filter((row) => !before.has(row.externalKey));
  if (added.length > 0) {
    await m.query(
      `INSERT INTO bank_sync_waiting_rows
         (user_id, bank_account_id, external_key, booking_date)
       SELECT $1, $2, t.external_key, t.booking_date
         FROM unnest($3::varchar[], $4::date[]) AS t(external_key, booking_date)
       ON CONFLICT (bank_account_id, external_key) DO NOTHING`,
      [
        userId,
        bankAccountId,
        added.map((row) => row.externalKey),
        added.map((row) => row.transactionDate),
      ],
    );
  }
  return waiting.size;
}

/** Forget every waiting row: the account was linked anew (`linkAccount`). */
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
