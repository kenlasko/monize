import type { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import {
  mergeIntoExisting,
  type DuplicateCandidate,
} from "../import-preview/possible-duplicates";
import type { BankRowOutcome } from "./bank-sync.constants";
import type { WaitingBankRow } from "./bank-sync-waiting-rows";

/**
 * How a decision about one bank row claims its ledger key
 * (docs/specs/import-duplicate-review.md section 4). A sync's write and an
 * approved proposal both come through here, so the two cannot differ. Every
 * claim is `INSERT ... ON CONFLICT (account_id, external_key) DO NOTHING`
 * (INV-BANKSYNC-001): null means another writer claimed the key first, and
 * nothing else was written. Otherwise the answer is the id of the ledger row,
 * which is what an undo deletes. The claim records what was decided (`outcome`),
 * which the list of downloaded transactions shows (spec section 7c).
 */
type ClaimedRow = Pick<
  WaitingBankRow,
  "externalKey" | "transactionDate" | "referenceNumber"
>;

/** What each decision about an existing transaction is recorded as. */
const DECISION_OUTCOMES = {
  merge: "merged",
  keep: "kept",
} as const satisfies Record<"merge" | "keep", BankRowOutcome>;

/** Add a bank row to the exceptions: a ledger row with no transaction, so no later sync imports it. */
export async function claimException(
  m: EntityManager,
  userId: string,
  accountId: string,
  row: Pick<ClaimedRow, "externalKey" | "transactionDate">,
): Promise<string | null> {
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
  return claimed[0]?.id ?? null;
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
): Promise<string | null> {
  const claimed = returnedRows<{ id: string }>(
    await m.query(
      `INSERT INTO bank_sync_imported_transactions
         (user_id, account_id, external_key, booking_date, transaction_id,
          outcome)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (account_id, external_key) DO NOTHING
       RETURNING id`,
      [
        userId,
        accountId,
        row.externalKey,
        row.transactionDate,
        existing.id,
        DECISION_OUTCOMES[decision],
      ],
    ),
  );
  if (claimed.length === 0) return null;
  if (decision === "merge") {
    // A bank row has no FITID of its own: the ledger row is its key.
    await mergeIntoExisting(m, userId, existing, {
      date: row.transactionDate,
      referenceNumber: row.referenceNumber,
      externalId: null,
    });
  }
  return claimed[0].id;
}
