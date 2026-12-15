import { EntityManager } from "typeorm";
import { Account } from "../accounts/entities/account.entity";
import { EmailReceiptParser } from "../email-receipts/entities/email-receipt-parser.entity";
import { ScheduledTransaction } from "../scheduled-transactions/entities/scheduled-transaction.entity";
import { Transaction } from "../transactions/entities/transaction.entity";
import { Warranty } from "../warranties/entities/warranty.entity";
import {
  CountedReference,
  RecordInUseEntry,
  REPORTS_JSON,
  RULES_JSON,
  aiReviewProposalIdCounts,
  countReferences,
  countReferencesById,
  jsonIdListSql,
} from "../common/helpers/record-in-use";
import { AI_REVIEW_PROPOSAL_PAYEE_ID_PATHS } from "../ai-review/ai-review-proposal-paths";
import { affectedRowCount } from "../common/db/query-result";
import { PayeeAlias } from "./entities/payee-alias.entity";
import { KmySyncEntity } from "../import/kmy/sync/entities/kmy-sync-entity.entity";
import {
  PayeeJsonMoves,
  repointPayeeJsonReferences,
} from "./payee-json-references";

/** One payee being folded into another, for one user. */
export interface PayeeReassignment {
  userId: string;
  sourcePayeeId: string;
  target: { id: string; name: string };
}

type MoveReference = (
  m: EntityManager,
  reassignment: PayeeReassignment,
) => Promise<number>;

/**
 * Every column with a foreign key to `payees(id)`, each with the statement that
 * points its rows at the surviving payee.
 *
 * A merge deletes the source payee. `transactions` and
 * `scheduled_transactions` have no `ON DELETE` action, so a row left on the
 * source makes the delete fail; `payee_aliases` cascades, so a left-behind alias
 * is deleted; every other column is `ON DELETE SET NULL`, so a row missing here
 * is silently cleared, which is how a merged payee's warranties, receipt
 * parsers, loan overpayment links and shared-expense people all lost their payee
 * (#2026). `payee-references.spec.ts` parses
 * `database/schema.sql` and fails when this and the schema disagree in either
 * direction, so a migration adding a reference to payees names this map.
 *
 * Keyed `table.column`; every statement is scoped to the merging user. Both
 * merge routes are owner-only (no `@AllowDelegate`). Do not open them to a
 * delegate without revisiting the two `shared_*` statements: those tables'
 * policies require `app_real_user_id()` to be the owner, so under a delegate
 * context the UPDATE matches no rows, raises no error, and the delete's
 * SET NULL then clears them.
 */
export const PAYEE_REFERENCE_MOVES = {
  "transactions.payee_id": async (m, { userId, sourcePayeeId, target }) =>
    (
      await m.update(
        Transaction,
        { payeeId: sourcePayeeId, userId },
        { payeeId: target.id, payeeName: target.name },
      )
    ).affected ?? 0,
  "scheduled_transactions.payee_id": async (
    m,
    { userId, sourcePayeeId, target },
  ) =>
    (
      await m.update(
        ScheduledTransaction,
        { payeeId: sourcePayeeId, userId },
        { payeeId: target.id, payeeName: target.name },
      )
    ).affected ?? 0,
  // ON DELETE CASCADE rather than SET NULL: an alias left behind is deleted.
  "payee_aliases.payee_id": async (m, { userId, sourcePayeeId, target }) =>
    (
      await m.update(
        PayeeAlias,
        { payeeId: sourcePayeeId, userId },
        { payeeId: target.id },
      )
    ).affected ?? 0,
  // ON DELETE CASCADE: a KMyMoney sync's mapping of its payee id follows the
  // merge, so the next sync uses the surviving payee rather than re-creating
  // the merged one by name (docs/specs/kmymoney-sync.md 6.4).
  "kmy_sync_entities.payee_id": async (m, { userId, sourcePayeeId, target }) =>
    (
      await m.update(
        KmySyncEntity,
        { payeeId: sourcePayeeId, userId },
        { payeeId: target.id },
      )
    ).affected ?? 0,
  "warranties.payee_id": async (m, { userId, sourcePayeeId, target }) =>
    (
      await m.update(
        Warranty,
        { payeeId: sourcePayeeId, userId },
        { payeeId: target.id },
      )
    ).affected ?? 0,
  // The revision is the parser's compare-and-swap counter: an editor holding
  // the old one must not write the deleted payee back over the move.
  "email_receipt_parsers.payee_id": async (
    m,
    { userId, sourcePayeeId, target },
  ) =>
    (
      await m.update(
        EmailReceiptParser,
        { payeeId: sourcePayeeId, userId },
        { payeeId: target.id, revision: () => "revision + 1" },
      )
    ).affected ?? 0,
  "accounts.overpayment_payee_id": async (
    m,
    { userId, sourcePayeeId, target },
  ) =>
    (
      await m.update(
        Account,
        { overpaymentPayeeId: sourcePayeeId, userId },
        { overpaymentPayeeId: target.id },
      )
    ).affected ?? 0,
  "shared_people.payee_id": async (m, { userId, sourcePayeeId, target }) =>
    affectedRowCount(
      await m.query(
        "UPDATE shared_people SET payee_id = $1 WHERE user_id = $2 AND payee_id = $3",
        [target.id, userId, sourcePayeeId],
      ),
    ),
  // The posting's accepted fingerprint is over the money effect alone, so
  // moving its payee does not flag the entry for review.
  "shared_postings.payee_id": async (m, { userId, sourcePayeeId, target }) =>
    affectedRowCount(
      await m.query(
        "UPDATE shared_postings SET payee_id = $1 WHERE user_id = $2 AND payee_id = $3",
        [target.id, userId, sourcePayeeId],
      ),
    ),
  // A category's tax form line naming the source (issue #3044) names the
  // target instead. Keyed (link, payee), so a link naming both keeps one
  // row: the target's rows are added where missing, then the source's are
  // removed (ON DELETE CASCADE would remove them too, but the count is what
  // moved). A link holds one list, so the copied `excluded` agrees with it.
  "category_tax_line_payees.payee_id": async (
    m,
    { userId, sourcePayeeId, target },
  ) => {
    await m.query(
      `INSERT INTO category_tax_line_payees
              (category_tax_line_id, payee_id, user_id, excluded)
       SELECT category_tax_line_id, $1, user_id, excluded
         FROM category_tax_line_payees
        WHERE user_id = $2 AND payee_id = $3
       ON CONFLICT (category_tax_line_id, payee_id) DO NOTHING`,
      [target.id, userId, sourcePayeeId],
    );
    return affectedRowCount(
      await m.query(
        "DELETE FROM category_tax_line_payees WHERE user_id = $1 AND payee_id = $2",
        [userId, sourcePayeeId],
      ),
    );
  },
  // A retirement plan kind's payee matcher (docs/specs/retirement-accounts.md
  // 6.4): the kind names the surviving payee, so it keeps counting the same
  // rows a merge now files under the survivor. A kind is one row with one
  // payee, so a plain UPDATE has no key to collide with. The merge locks the
  // source first (`lockMergedPayees`), so a plan write still adding a kind on
  // it has committed before this runs. A plain delete (not a merge) clears
  // it in `PayeesService.remove` (`movePlanKindPayees`), recording the kinds
  // for its undo; see PAYEE_REFERENCE_COUNTS.
  "retirement_plan_kinds.payee_id": async (
    m,
    { userId, sourcePayeeId, target },
  ) =>
    affectedRowCount(
      await m.query(
        "UPDATE retirement_plan_kinds SET payee_id = $1 WHERE user_id = $2 AND payee_id = $3",
        [target.id, userId, sourcePayeeId],
      ),
    ),
} as const satisfies Record<string, MoveReference>;

export type PayeeReferenceColumn = keyof typeof PAYEE_REFERENCE_MOVES;

/**
 * Row-lock the payees a merge deletes (and any other payee it will lock),
 * `FOR UPDATE` in one ascending pass, before `reassignPayeeReferences`. A
 * merge's UPDATEs do not see a row another transaction is still inserting, so
 * without this a retirement plan write that read the source `FOR KEY SHARE`
 * and is adding a kind on it commits that kind after the UPDATE passed it by,
 * and the source's delete then clears it by `ON DELETE SET NULL`. With the
 * lock taken first, such a write makes the merge wait before its first
 * UPDATE, and one arriving later waits for the merge and then finds the
 * source gone (its translated 404). Ascending, as the plan write takes its
 * key-share locks, so the two never wait on each other in a cycle
 * (`docs/concurrency-and-idempotency.md`, the payee merge row).
 */
export async function lockMergedPayees(
  m: EntityManager,
  userId: string,
  payeeIds: readonly string[],
): Promise<void> {
  if (payeeIds.length === 0) return;
  await m.query(
    `SELECT id FROM payees
      WHERE user_id = $1 AND id = ANY($2::uuid[])
      ORDER BY id FOR UPDATE`,
    [userId, [...new Set(payeeIds)]],
  );
}

/**
 * Point every row that references `sourcePayeeId` at the target, inside the
 * caller's transaction, so the source can then be deleted without its foreign
 * keys clearing anything. Returns the rows moved per column.
 */
export async function reassignPayeeReferences(
  m: EntityManager,
  reassignment: PayeeReassignment,
): Promise<Record<PayeeReferenceColumn, number> & { json: PayeeJsonMoves }> {
  const moved = {} as Record<PayeeReferenceColumn, number>;
  for (const column of Object.keys(
    PAYEE_REFERENCE_MOVES,
  ) as PayeeReferenceColumn[]) {
    moved[column] = await PAYEE_REFERENCE_MOVES[column](m, reassignment);
  }
  // Ids kept in JSON have no foreign key; see payee-json-references.ts.
  const json = await repointPayeeJsonReferences(
    m,
    reassignment.userId,
    reassignment.sourcePayeeId,
    reassignment.target.id,
  );
  return { ...moved, json };
}

type CountedColumn = Exclude<
  PayeeReferenceColumn,
  | "payee_aliases.payee_id"
  | "kmy_sync_entities.payee_id"
  | "retirement_plan_kinds.payee_id"
>;

/** What blocks deleting a payee: one entry per kind of row still pointing at it. */
export type PayeeReferenceKind =
  | "transactions"
  | "scheduledTransactions"
  | "warranties"
  | "emailReceiptParsers"
  | "loanOverpaymentPayee"
  | "sharedPeople"
  | "sharedPostings"
  | "categoryTaxLines"
  | "rules"
  | "customReports"
  | "aiReviewProposals";

const countRows = (table: string) =>
  `SELECT count(*)::int AS count FROM ${table} WHERE user_id = $1 AND payee_id = $2`;
/** The same count for every payee at once: `$1` the user, rows of `id`, `count`. */
const countRowsById = (table: string) =>
  `SELECT payee_id AS id, count(*)::int AS count FROM ${table} WHERE user_id = $1 AND payee_id IS NOT NULL GROUP BY payee_id`;

/**
 * How a delete counts each column of `PAYEE_REFERENCE_MOVES` (typed to the same
 * keys, so a new reference cannot be moved without being counted). Aliases are
 * part of the payee and cascade, so they are not counted; a retirement plan
 * kind's payee does not block a delete, which clears it and records the kinds
 * for its undo (the kind then counts nothing, spec 6.4), so it is moved by a
 * merge and not counted either; only an undo of the payee's create, which
 * records nothing, is refused while a kind names it (`undo-references.ts`).
 * The loan link reports account ids so the client can link to the account.
 */
const PAYEE_REFERENCE_COUNTS: Record<
  CountedColumn,
  CountedReference & { kind: PayeeReferenceKind }
> = {
  "transactions.payee_id": {
    kind: "transactions",
    sql: countRows("transactions"),
    listSql: countRowsById("transactions"),
  },
  "scheduled_transactions.payee_id": {
    kind: "scheduledTransactions",
    sql: countRows("scheduled_transactions"),
    listSql: countRowsById("scheduled_transactions"),
  },
  "warranties.payee_id": {
    kind: "warranties",
    sql: countRows("warranties"),
    listSql: countRowsById("warranties"),
  },
  "email_receipt_parsers.payee_id": {
    kind: "emailReceiptParsers",
    sql: countRows("email_receipt_parsers"),
    listSql: countRowsById("email_receipt_parsers"),
  },
  "accounts.overpayment_payee_id": {
    kind: "loanOverpaymentPayee",
    sql: "SELECT id FROM accounts WHERE user_id = $1 AND overpayment_payee_id = $2",
    listSql:
      "SELECT overpayment_payee_id AS id, count(*)::int AS count FROM accounts WHERE user_id = $1 AND overpayment_payee_id IS NOT NULL GROUP BY overpayment_payee_id",
    ids: true,
  },
  "shared_people.payee_id": {
    kind: "sharedPeople",
    sql: countRows("shared_people"),
    listSql: countRowsById("shared_people"),
  },
  "shared_postings.payee_id": {
    kind: "sharedPostings",
    sql: countRows("shared_postings"),
    listSql: countRowsById("shared_postings"),
  },
  // A tax form line counting or leaving out the payee (issue #3044): deleting
  // it would silently change what the line counts, so the delete is refused
  // and names the lines, as it does a rule.
  "category_tax_line_payees.payee_id": {
    kind: "categoryTaxLines",
    sql: countRows("category_tax_line_payees"),
    listSql: countRowsById("category_tax_line_payees"),
  },
};

/**
 * Rules keep a payee id inside `condition` / `actions` JSONB, with no foreign
 * key, so a delete leaves it dangling and the rule turns invalid. A UUID has no
 * LIKE wildcard and is unique, so a text match is exact.
 * shortcut: matches the id anywhere in the JSON text; fine for UUIDs.
 */
const PAYEE_RULES_REFERENCE: CountedReference = {
  kind: "rules",
  like: true,
  sql: "SELECT count(*)::int AS count FROM transaction_rules WHERE user_id = $1 AND (lower(condition::text) LIKE $2 OR lower(actions::text) LIKE $2)",
  listSql: jsonIdListSql({ ...RULES_JSON, target: "payees" }),
};

/** Saved reports keep a payee id in `filters` JSONB; same shortcut as the rules. */
const PAYEE_REPORTS_REFERENCE: CountedReference = {
  kind: "customReports",
  like: true,
  sql: "SELECT count(*)::int AS count FROM custom_reports WHERE user_id = $1 AND lower(filters::text) LIKE $2",
  listSql: jsonIdListSql({ ...REPORTS_JSON, target: "payees" }),
};

/** A proposal still waiting for approval holds the payee its name resolved to. */
const PAYEE_AI_REVIEW_REFERENCE: CountedReference = {
  kind: "aiReviewProposals",
  ...aiReviewProposalIdCounts(AI_REVIEW_PROPOSAL_PAYEE_ID_PATHS, "payees"),
};

/**
 * How many rows point at each of the user's payees, by the same references
 * `findPayeeReferences` refuses a delete for, so the list's count and the 409
 * agree.
 */
export function countPayeeUsage(
  m: EntityManager,
  userId: string,
): Promise<Map<string, number>> {
  return countReferencesById(
    m,
    userId,
    [
      ...Object.values(PAYEE_REFERENCE_COUNTS),
      PAYEE_RULES_REFERENCE,
      PAYEE_REPORTS_REFERENCE,
      PAYEE_AI_REVIEW_REFERENCE,
    ].map((c) => c.listSql),
  );
}

/**
 * Every kind of row that still points at the payee, with a count above zero.
 * Run inside the delete's transaction, after locking the payee row.
 */
export function findPayeeReferences(
  m: EntityManager,
  userId: string,
  payeeId: string,
): Promise<RecordInUseEntry[]> {
  // A UUID is valid in either case; JSON keeps it lowercase and LIKE is exact.
  return countReferences(m, userId, payeeId.toLowerCase(), [
    ...Object.values(PAYEE_REFERENCE_COUNTS),
    PAYEE_RULES_REFERENCE,
    PAYEE_REPORTS_REFERENCE,
    PAYEE_AI_REVIEW_REFERENCE,
  ]);
}
