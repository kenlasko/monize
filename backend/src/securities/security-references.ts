import { EntityManager } from "typeorm";
import {
  RecordInUseEntry,
  ReferenceCount,
  aiReviewProposalIdCounts,
  countReferences,
} from "../common/helpers/record-in-use";
import { AI_REVIEW_PROPOSAL_SECURITY_ID_PATHS } from "../ai-review/ai-review-proposal-paths";

/** What blocks deleting a security: one entry per kind of row still using it. */
export type SecurityReferenceKind =
  | "holdings"
  | "investmentTransactions"
  | "scheduledTransactions"
  | "gemStrategies"
  | "securityDocuments"
  | "aiReviewProposals";

/**
 * How deleting a security treats each column with a foreign key to
 * `securities(id)`:
 *  - `refuse`: counted; any row blocks the delete (409 RECORD_IN_USE).
 *  - `clear`: history the schema deliberately keeps with the link nulled (a
 *    strategy's past signals).
 *  - `part`: the security's own data; it goes with the security, not counted.
 *    `holdings.security_id` is refused only while the position is nonzero; a
 *    zero-quantity holding is bookkeeping that `SecuritiesService.remove`
 *    deletes first.
 *
 * Keyed `table.column`; `security-references.spec.ts` parses
 * `database/schema.sql` and fails when this and the foreign keys disagree in
 * either direction, so a migration adding a reference names this map.
 */
export const SECURITY_REFERENCES = {
  "holdings.security_id": {
    policy: "refuse",
    kind: "holdings",
    sql: "SELECT count(*)::int AS count FROM holdings h JOIN accounts a ON a.id = h.account_id WHERE a.user_id = $1 AND h.security_id = $2 AND ABS(h.quantity) > 0.00000001",
  },
  // A record read: includes VOID, a VOID row still references the security.
  "investment_transactions.security_id": {
    policy: "refuse",
    kind: "investmentTransactions",
    sql: "SELECT count(*)::int AS count FROM investment_transactions WHERE user_id = $1 AND security_id = $2",
  },
  "scheduled_transactions.investment_security_id": {
    policy: "refuse",
    kind: "scheduledTransactions",
    sql: "SELECT count(*)::int AS count FROM scheduled_transactions WHERE user_id = $1 AND investment_security_id = $2",
  },
  "scheduled_transaction_splits.investment_security_id": {
    policy: "refuse",
    kind: "scheduledTransactions",
    sql: "SELECT count(*)::int AS count FROM scheduled_transaction_splits s JOIN scheduled_transactions t ON t.id = s.scheduled_transaction_id WHERE t.user_id = $1 AND s.investment_security_id = $2",
  },
  "gem_strategy_assets.security_id": {
    policy: "refuse",
    kind: "gemStrategies",
    sql: "SELECT count(*)::int AS count FROM gem_strategy_assets WHERE user_id = $1 AND security_id = $2",
  },
  // Signal history: SET NULL on purpose and no way to remove a signal.
  "gem_strategy_signals.target_security_id": { policy: "clear" },
  "security_documents.security_id": {
    policy: "refuse",
    kind: "securityDocuments",
    sql: "SELECT count(*)::int AS count FROM security_documents WHERE user_id = $1 AND security_id = $2",
  },
  "security_prices.security_id": { policy: "part" },
  // A record of the splits the security had; it goes with the security (SSH-6).
  "security_splits.security_id": { policy: "part" },
  // The contract terms of a GIC (docs/specs/term-deposits.md section 4).
  "term_deposits.security_id": { policy: "part" },
  "security_tags.security_id": { policy: "part" },
  // A KMyMoney sync's mapping of its security id (docs/specs/kmymoney-sync.md 4.3).
  "kmy_sync_entities.security_id": { policy: "part" },
} as const satisfies Record<
  string,
  | { policy: "refuse"; kind: SecurityReferenceKind; sql: string }
  | { policy: "part" | "clear" }
>;

/**
 * Every kind of row that still uses the security, with a count above zero. Run
 * inside the delete's transaction, after locking the security row. Each
 * `refuse` entry's `sql` takes `$1` the user and `$2` the security; the
 * holdings query counts a nonzero position only (ABS() covers rounding
 * residue) and the investment one includes VOID, a row that still references it.
 */
export function findSecurityReferences(
  m: EntityManager,
  userId: string,
  securityId: string,
): Promise<RecordInUseEntry[]> {
  return countReferences(m, userId, securityId.toLowerCase(), [
    ...Object.values(SECURITY_REFERENCES).flatMap((ref) =>
      ref.policy === "refuse" ? [ref] : [],
    ),
    ...JSON_REFERENCES,
  ]);
}

/**
 * A security id kept inside JSONB has no foreign key, so the delete would leave
 * it dangling. A split override's investment line names it at
 * `splits[].investment.securityId`; the id is read from that path, not matched
 * in the text. Only overrides on or after the schedule's `next_due_date` count
 * (as `account-schedule-references.ts` does): an earlier occurrence has been
 * posted or skipped, so its override is history that is never posted again.
 * An override with `is_split = false` never posts its splits, so its lines are
 * not counted either. A schedule that names the security in its own columns is
 * already counted by the foreign-key entries above, so it is left out here and
 * the 409 does not count it twice.
 */
const JSON_REFERENCES: readonly ReferenceCount[] = [
  {
    kind: "scheduledTransactions",
    sql: `SELECT count(DISTINCT st.id)::int AS count
            FROM scheduled_transaction_overrides sto
            JOIN scheduled_transactions st
              ON st.id = sto.scheduled_transaction_id
             AND sto.original_date >= st.next_due_date
           CROSS JOIN LATERAL jsonb_array_elements(
             CASE WHEN jsonb_typeof(sto.splits) = 'array'
                  THEN sto.splits ELSE '[]'::jsonb END) line
           WHERE st.user_id = $1
             AND sto.is_split IS NOT FALSE
             AND lower(line->'investment'->>'securityId') = $2
             AND st.investment_security_id::text IS DISTINCT FROM $2
             AND NOT EXISTS (
               SELECT 1 FROM scheduled_transaction_splits sts
                WHERE sts.scheduled_transaction_id = st.id
                  AND sts.investment_security_id::text = $2)`,
  },
  // A trade proposal still waiting for approval names its security.
  {
    kind: "aiReviewProposals",
    sql: aiReviewProposalIdCounts(
      AI_REVIEW_PROPOSAL_SECURITY_ID_PATHS,
      "securities",
    ).sql,
  },
];
