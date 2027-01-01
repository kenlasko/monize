import type { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import {
  mergeIntoExisting,
  type DuplicateCandidate,
} from "../import-preview/possible-duplicates";
import type { WaitingBankRow } from "./bank-sync-waiting-rows";

/**
 * How a decision about one bank row claims its ledger key
 * (docs/specs/import-duplicate-review.md section 4). A sync's write and an
 * approved proposal both come through here, so the two cannot differ. Every
 * claim is `INSERT ... ON CONFLICT (account_id, external_key) DO NOTHING`
 * (INV-BANKSYNC-001): false means another writer claimed the key first, and
 * nothing else was written.
 */
type ClaimedRow = Pick<
  WaitingBankRow,
  "externalKey" | "transactionDate" | "referenceNumber"
>;

/** Add a bank row to the exceptions: a ledger row with no transaction, so no later sync imports it. */
export async function claimException(
  m: EntityManager,
  userId: string,
  accountId: string,
  row: Pick<ClaimedRow, "externalKey" | "transactionDate">,
): Promise<boolean> {
  const claimed = returnedRows<{ id: string }>(
    await m.query(
      `INSERT INTO bank_sync_imported_transactions
         (user_id, account_id, external_key, booking_date, excluded_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (account_id, external_key) DO NOTHING
       RETURNING id`,
      [userId, accountId, row.externalKey, row.transactionDate],
    ),
  );
  return claimed.length > 0;
}

/**
 * Merge or keep: the bank row's key is claimed for the existing transaction,
 * so no later sync brings the row back. A merge then gives the existing
 * transaction the bank's date (not for a transfer leg or a split parent), its
 * reference when it has one, and status Cleared; its payee, category, splits,
 * tags and memo stay.
 */
export async function claimForExisting(
  m: EntityManager,
  userId: string,
  accountId: string,
  row: ClaimedRow,
  existing: DuplicateCandidate,
  decision: "merge" | "keep",
): Promise<boolean> {
  const claimed = returnedRows<{ id: string }>(
    await m.query(
      `INSERT INTO bank_sync_imported_transactions
         (user_id, account_id, external_key, booking_date, transaction_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (account_id, external_key) DO NOTHING
       RETURNING id`,
      [userId, accountId, row.externalKey, row.transactionDate, existing.id],
    ),
  );
  if (claimed.length === 0) return false;
  if (decision === "merge") {
    // A bank row has no FITID of its own: the ledger row is its key.
    await mergeIntoExisting(m, userId, existing, {
      date: row.transactionDate,
      referenceNumber: row.referenceNumber,
      externalId: null,
    });
  }
  return true;
}
