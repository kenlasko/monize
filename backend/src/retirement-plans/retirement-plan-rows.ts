import { EntityManager } from "typeorm";
import { rateBasisColumnsSql } from "../built-in-reports/report-currency.service";
import { ownTransferLegs } from "../built-in-reports/transfer-rate-sql";
import { Category } from "../categories/entities/category.entity";
import { assetValueChangeExclusionSql } from "../common/asset-value-change-filter.util";
import { investmentExclusionSql } from "../common/investment-filter.util";
import { LEDGER_MOVEMENT_PREDICATE } from "../common/ledger-balance.sql";
import { PlanKindMatcher, RetirementPlanRow } from "./retirement-plan-row";

/**
 * A plan's candidate rows (docs/specs/retirement-accounts.md decision 8 and
 * truth table C) and the kind each counts in (decision 7). This is the one
 * read RA-4 names: the page converts the rows to the plan's currency and the
 * Tax Summary to the report's, so nothing here knows which surface asked.
 */

/** What a kind's matchers read off a candidate row. */
export interface KindMatchFacts {
  /** The row's category: a split line's own, else its transaction's. */
  categoryId: string | null;
  /** The row's payee: a split line's is its parent transaction's. */
  payeeId: string | null;
  /** The incoming leg of a transfer from outside the plan; false for a transfer out. */
  transferIn: boolean;
}

/** Each of the owner's categories to its parent; a root maps to null. */
export type CategoryParents = ReadonlyMap<string, string | null>;

/**
 * True when `categoryId` is `ancestorId` or one of its descendants. Walks up
 * the parents of the one row's category, so one tree loaded once answers
 * every kind; a cycle in stored data ends the walk rather than looping.
 */
export function isCategoryWithin(
  categoryId: string | null,
  ancestorId: string,
  parents: CategoryParents,
): boolean {
  const seen = new Set<string>();
  let current = categoryId;
  while (current !== null && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = parents.get(current) ?? null;
  }
  return false;
}

/**
 * Whether one kind matches a row: every matcher the kind sets must match, and
 * a kind that sets none matches nothing (it is "Not tracked", spec section 11).
 * `matchTransfersIn` matches only a transfer in, so a kind with it and a
 * category matches only transfers in carrying that category. A kind without it
 * takes a transfer out of the plan too, which lowers its total.
 */
export function kindMatches(
  kind: PlanKindMatcher,
  row: KindMatchFacts,
  parents: CategoryParents,
): boolean {
  const setsNothing =
    kind.categoryId === null && kind.payeeId === null && !kind.matchTransfersIn;
  if (setsNothing) return false;
  if (
    kind.categoryId !== null &&
    !isCategoryWithin(row.categoryId, kind.categoryId, parents)
  ) {
    return false;
  }
  if (kind.payeeId !== null && row.payeeId !== kind.payeeId) return false;
  if (kind.matchTransfersIn && !row.transferIn) return false;
  return true;
}

/** The first kind, in the order given, that matches the row; else null (RA-2). */
export function firstMatchingKind(
  kinds: readonly PlanKindMatcher[],
  row: KindMatchFacts,
  parents: CategoryParents,
): string | null {
  return kinds.find((kind) => kindMatches(kind, row, parents))?.id ?? null;
}

/** One candidate as the read returns it, before a kind is named. */
interface RawCandidate {
  transaction_id: string;
  split_id: string | null;
  account_id: string;
  date: string;
  amount: string;
  transfer_in: boolean;
  category_id: string | null;
  payee_id: string | null;
  currency_code: string;
  tx_date: string | null;
  own_rate: string | number | null;
  other_transaction_id: string | null;
  other_split_id: string | null;
}

/** `account` is in the plan on `date`: one of its account rows holds the date. */
function inPlanOn(account: string, date: string): string {
  return `EXISTS (
            SELECT 1 FROM plan_accounts op
             WHERE op.account_id = ${account}
               AND (op.valid_from IS NULL OR op.valid_from <= ${date})
               AND (op.valid_to IS NULL OR op.valid_to >= ${date})
          )`;
}

/** The plan account row holding the transaction's date, as a join condition. */
const HELD_BY_PLAN = `pa.account_id = t.account_id
         AND (pa.valid_from IS NULL OR pa.valid_from <= t.transaction_date)
         AND (pa.valid_to IS NULL OR pa.valid_to >= t.transaction_date)`;

/** Neither VOID nor a split child row: the shared ledger movement predicate. */
const LIVE_ROW = LEDGER_MOVEMENT_PREDICATE;

/**
 * The read. `$1` the owner, `$2` the plan, `$3`/`$4` the dates, `$5` the
 * currency the rate basis targets. Two arms, each over a plan account on the
 * row's own date:
 *
 * - whole rows (no split): an ordinary row, or the plan account's leg of a
 *   transfer whose other account is not in the plan that day, money in or out.
 *   That leg is a plain transfer's, or the row a split's transfer line created
 *   in the plan account (`docs/financial-semantics.md` section 2): its link
 *   points at the split parent, whose account is the other account, and the
 *   parent's line linking back to it (`src`) lends its category when the row
 *   carries none. A link to a row the owner cannot see (a cross-owner
 *   transfer) leaves the other account unknown, so it is outside the plan.
 * - split lines of a split parent in a plan account: a category line, or a
 *   transfer line to or from an account outside the plan.
 *
 * A transfer between two accounts of the plan is never a candidate: its legs
 * would cancel. The investment exclusion is by linkage only (an investment
 * transaction's cash side and its embedded split lines): the plan's own
 * accounts already scope the read, so
 * the brokerage-sleeve clause is left out and money transferred straight into
 * a plan's brokerage half counts, as the Tax Summary counts that transfer on
 * its outgoing leg today. The asset-revaluation exclusion is the Tax
 * Summary's own.
 */
function candidateSql(userId: string): string {
  return `
    WITH plan_accounts AS (
      SELECT account_id, valid_from, valid_to
        FROM retirement_plan_accounts
       WHERE user_id = $1 AND plan_id = $2
    )
    SELECT * FROM (
      SELECT
        t.id AS transaction_id,
        src.id AS split_id,
        t.account_id,
        TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS date,
        t.amount::text AS amount,
        (t.is_transfer AND t.amount > 0) AS transfer_in,
        COALESCE(t.category_id, src.category_id) AS category_id,
        CASE WHEN src.id IS NOT NULL THEN COALESCE(t.payee_id, lt.payee_id)
             ELSE t.payee_id END AS payee_id,
        t.currency_code,
        ${rateBasisColumnsSql("$5", "t", ownTransferLegs(userId, "$1"))},
        lt.id AS other_transaction_id,
        src.id AS other_split_id
      FROM transactions t
      JOIN plan_accounts pa ON ${HELD_BY_PLAN}
      LEFT JOIN transactions lt
        ON t.is_transfer
       AND lt.id = t.linked_transaction_id
       AND lt.user_id = $1
      LEFT JOIN transaction_splits src
        ON lt.is_split IS TRUE
       AND src.transaction_id = lt.id
       AND src.linked_transaction_id = t.id
       AND src.transfer_account_id IS NOT NULL
      WHERE t.user_id = $1
        AND t.transaction_date >= $3
        AND t.transaction_date <= $4
        AND t.is_split IS NOT TRUE
        AND ${LIVE_ROW}
        AND ${investmentExclusionSql({ transactionAlias: "t" })}
        AND ${assetValueChangeExclusionSql("t")}
        AND (t.is_transfer = false
             OR (t.amount <> 0
                 AND NOT ${inPlanOn("lt.account_id", "t.transaction_date")}))
      UNION ALL
      SELECT
        t.id AS transaction_id,
        ts.id AS split_id,
        t.account_id,
        TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS date,
        ts.amount::text AS amount,
        (ts.transfer_account_id IS NOT NULL AND ts.amount > 0) AS transfer_in,
        COALESCE(ts.category_id, t.category_id) AS category_id,
        t.payee_id,
        t.currency_code,
        ${rateBasisColumnsSql("$5", "t", ownTransferLegs(userId, "$1", "ts"))},
        CASE WHEN ts.transfer_account_id IS NOT NULL
             THEN ts.linked_transaction_id END AS other_transaction_id,
        NULL::uuid AS other_split_id
      FROM transactions t
      JOIN plan_accounts pa ON ${HELD_BY_PLAN}
      JOIN transaction_splits ts ON ts.transaction_id = t.id
      WHERE t.user_id = $1
        AND t.transaction_date >= $3
        AND t.transaction_date <= $4
        AND t.is_split = true
        AND ${LIVE_ROW}
        AND ${investmentExclusionSql({ transactionAlias: "t", splitAlias: "ts" })}
        AND ${assetValueChangeExclusionSql("t", "ts")}
        AND (ts.transfer_account_id IS NULL
             OR (ts.amount <> 0
                 AND NOT ${inPlanOn("ts.transfer_account_id", "t.transaction_date")}))
    ) candidates
    ORDER BY date, transaction_id, split_id`;
}

/**
 * A plan's rows dated within `range`: every row some kind matched, with the
 * first kind it matched (kinds in `position` order), and every unmatched
 * transfer in with `kindId: null` (decision 11). An unmatched ordinary row
 * (interest, a dividend's category line) or transfer out is dropped. Runs on the caller's
 * transaction (`withScopedDb`); the two reads are awaited in turn.
 */
export async function loadRetirementPlanRows(
  m: EntityManager,
  userId: string,
  planId: string,
  kinds: readonly PlanKindMatcher[],
  range: { startDate: string; endDate: string },
  convertTo: string,
  /** The owner's category tree, when the caller already read it for another plan. */
  preloadedParents?: CategoryParents,
): Promise<RetirementPlanRow[]> {
  const parents =
    preloadedParents ?? (await loadCategoryParents(m, userId, kinds));
  const raw: RawCandidate[] = await m.query(candidateSql(userId), [
    userId,
    planId,
    range.startDate,
    range.endDate,
    convertTo,
  ]);
  const rows: RetirementPlanRow[] = [];
  for (const candidate of raw) {
    const facts: KindMatchFacts = {
      categoryId: candidate.category_id,
      payeeId: candidate.payee_id,
      transferIn: candidate.transfer_in === true,
    };
    const kindId = firstMatchingKind(kinds, facts, parents);
    if (kindId === null && !facts.transferIn) continue;
    rows.push({
      transactionId: candidate.transaction_id,
      splitId: candidate.split_id,
      accountId: candidate.account_id,
      date: candidate.date,
      amount: candidate.amount,
      transferIn: facts.transferIn,
      kindId,
      currency_code: candidate.currency_code,
      tx_date: candidate.tx_date,
      own_rate: candidate.own_rate,
      otherLeg:
        candidate.other_transaction_id === null
          ? null
          : {
              transactionId: candidate.other_transaction_id,
              splitId: candidate.other_split_id,
            },
    });
  }
  return rows;
}

/** The owner's category tree, read only when some kind names a category. */
export async function loadCategoryParents(
  m: EntityManager,
  userId: string,
  kinds: readonly PlanKindMatcher[],
): Promise<CategoryParents> {
  if (!kinds.some((kind) => kind.categoryId !== null)) return new Map();
  const categories = await m.find(Category, {
    where: { userId },
    select: ["id", "parentId"],
  });
  return new Map(categories.map((c) => [c.id, c.parentId ?? null]));
}
