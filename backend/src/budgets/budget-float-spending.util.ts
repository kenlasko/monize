import type { ObjectLiteral, Repository, SelectQueryBuilder } from "typeorm";
import { categoryTypeIs } from "../categories/category-type.util";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import type { BudgetCategory } from "./entities/budget-category.entity";
import { splitByRateBasis } from "../built-in-reports/rate-basis-parts";
import {
  investmentLinkedSplitExclusion,
  investmentLinkedTransactionExclusion,
} from "../common/investment-filter.util";
import {
  investmentCategoryPostingsSql,
  postingFilterSql,
} from "../common/investment-category-postings";
import { assetValueChangeExclusionSql } from "../common/asset-value-change-filter.util";
import {
  excludeBudgetAccounts,
  OWN_RATE_COLUMNS,
  type SpendingRow,
} from "./budget-spending.util";

/**
 * The budget float line (docs/specs/budget-float-line.md): a line with no
 * category whose actual is the spending in the budget's scope that no other
 * line of the budget counts (INV-BUDGET-005).
 *
 * The spending maps of `CategorySpending` key the float's figures under
 * `FLOAT_SPENDING_KEY`, which is never a category id (those are UUIDs), so
 * every resolver reads a line through `lineSpendingKey` and the float needs no
 * map of its own.
 */
export const FLOAT_SPENDING_KEY = "float";

/** The float breakdown's key for the postings with no category. */
export const UNCATEGORIZED_FLOAT_KEY = "";

/**
 * The key a line's category figures are held under in the spending maps: its
 * category, or the float's key; `null` for a line that reads no category
 * figure (a transfer line, or a category line whose category was deleted).
 */
export function lineSpendingKey(
  bc: Pick<BudgetCategory, "categoryId" | "isFloat">,
): string | null {
  if (bc.isFloat) return FLOAT_SPENDING_KEY;
  return bc.categoryId;
}

/**
 * Every category a line of the budget counts: its lined categories and the
 * descendants a subcategory roll-up gives them (`readCategoryOwners`'s keys).
 * The float counts what this set leaves out (INV-BUDGET-005); one definition
 * for the actuals, the transactions page's status and the register filter.
 */
export function floatClaimedCategoryIds(
  linedCategoryIds: Iterable<string>,
  owners: ReadonlyMap<string, string>,
): string[] {
  return [...new Set([...linedCategoryIds, ...owners.keys()])];
}

/**
 * A whole row with no category that is the float's if it is an outflow: not a
 * split line's parent's child and not a transfer (spec section 3, rules 1 and
 * 3). `t` is the transaction alias as the caller's SQL names it.
 */
export function floatWholeUncategorizedSql(t: string): string {
  return `${t}.category_id IS NULL AND ${t}.parent_transaction_id IS NULL AND ${t}.is_transfer = false`;
}

/** A split line with no category that is the float's if it is an outflow. */
export function floatSplitUncategorizedSql(t: string, s: string): string {
  return `${s}.category_id IS NULL AND ${t}.is_transfer = false AND ${s}.transfer_account_id IS NULL`;
}

export interface FloatReadInput {
  transactionsRepository: Repository<Transaction>;
  splitsRepository: Repository<TransactionSplit>;
  userId: string;
  periodStart: string;
  periodEnd: string;
  excludedAccountIds: readonly string[];
  /**
   * Every category a line of the budget counts: the lined categories of the
   * WHOLE budget and the descendants a subcategory roll-up gives them
   * (INV-BUDGET-004). Never a caller's subset of lines.
   */
  claimedCategoryIds: readonly string[];
  /** The budget's currency. */
  currency: string;
  paceThrough?: string;
}

/**
 * The postings the float counts, grouped by their own category
 * (`UNCATEGORIZED_FLOAT_KEY` for none), currency and date like every other
 * line's rows, so the caller converts and folds them the same way.
 *
 * A posting is the float's when it is in the budget's scope (dates, accounts
 * less the excluded ones, not VOID, not investment-linked, not an asset's
 * value change) and:
 *
 * 1. it is not a transfer: a whole row with `is_transfer = false`, a split line
 *    with no `transfer_account_id`, and no Transfer category;
 * 2. its category is an Expense one no line claims, or it has none;
 * 3. with no category, it is an outflow. An uncategorized inflow may be a
 *    paycheque as easily as a refund, so it is left out of the figure and
 *    counted in the row's `skippedInflows` instead (spec section 3, F1), with
 *    its sum in `skippedInflowTotal` for a report that shows it as income.
 *
 * Investment charge postings in an unclaimed Expense category count, as they
 * would on a line of their category.
 */
export async function readFloatRows(
  input: FloatReadInput,
): Promise<SpendingRow[]> {
  const {
    transactionsRepository,
    splitsRepository,
    userId,
    periodStart,
    periodEnd,
    excludedAccountIds,
    currency,
    paceThrough,
  } = input;
  const claimed = [...input.claimedCategoryIds];
  const dateExpr = "TO_CHAR(t.transaction_date, 'YYYY-MM-DD')";
  const rows: SpendingRow[] = [];
  // The budget's excluded accounts and the own-rate columns, as every line's
  // read applies them.
  const scoped = <T extends ObjectLiteral>(
    qb: SelectQueryBuilder<T>,
  ): SelectQueryBuilder<T> => {
    excludeBudgetAccounts(qb, excludedAccountIds);
    splitByRateBasis(qb, OWN_RATE_COLUMNS, currency, { byDay: false });
    return qb;
  };

  // An uncategorized posting is read for its count even when it is an inflow;
  // the FILTER keeps the inflow out of the figure. An uncategorized transfer
  // is money moving, never spending. A transfer leg holding an unclaimed
  // Expense category is the float's, as a line on that category would count
  // it (INV-BUDGET-005): attribution never depends on whether a line exists.
  const wholeUncategorized = floatWholeUncategorizedSql("t");
  const wholeQb = transactionsRepository
    .createQueryBuilder("t")
    .leftJoin("t.category", "fc")
    .select("COALESCE(t.category_id::text, '')", "key")
    .addSelect("t.currency_code", "currencyCode")
    .addSelect(dateExpr, "txDate")
    .addSelect(
      `COALESCE(SUM(t.amount) FILTER (WHERE NOT (${wholeUncategorized} AND t.amount > 0)), 0)`,
      "total",
    )
    .addSelect(
      `COUNT(*) FILTER (WHERE ${wholeUncategorized} AND t.amount > 0)`,
      "skippedInflows",
    )
    .addSelect(
      `SUM(t.amount) FILTER (WHERE ${wholeUncategorized} AND t.amount > 0)`,
      "skippedInflowTotal",
    )
    .where("t.user_id = :userId", { userId })
    .andWhere("t.transaction_date >= :periodStart", { periodStart })
    .andWhere("t.transaction_date <= :periodEnd", { periodEnd })
    .andWhere("t.status != :void", { void: "VOID" })
    .andWhere("t.is_split = false")
    .andWhere(investmentLinkedTransactionExclusion("t"))
    .andWhere(assetValueChangeExclusionSql("t"))
    .andWhere(
      `((${wholeUncategorized}) OR (${categoryTypeIs("fc", "expense")} AND NOT (t.category_id = ANY(CAST(:floatClaimed AS uuid[])))))`,
      { floatClaimed: claimed },
    )
    .groupBy("t.category_id")
    .addGroupBy("t.currency_code")
    .addGroupBy("t.transaction_date");
  if (paceThrough) wholeQb.addSelect("SUM(-LEAST(t.amount, 0))", "purchases");
  rows.push(...(await scoped(wholeQb).getRawMany()));

  const splitUncategorized = floatSplitUncategorizedSql("t", "s");
  const splitQb = splitsRepository
    .createQueryBuilder("s")
    .innerJoin("s.transaction", "t")
    .leftJoin("s.category", "fc")
    .select("COALESCE(s.category_id::text, '')", "key")
    .addSelect("t.currency_code", "currencyCode")
    .addSelect(dateExpr, "txDate")
    .addSelect(
      `COALESCE(SUM(s.amount) FILTER (WHERE NOT (${splitUncategorized} AND s.amount > 0)), 0)`,
      "total",
    )
    .addSelect(
      `COUNT(*) FILTER (WHERE ${splitUncategorized} AND s.amount > 0)`,
      "skippedInflows",
    )
    .addSelect(
      `SUM(s.amount) FILTER (WHERE ${splitUncategorized} AND s.amount > 0)`,
      "skippedInflowTotal",
    )
    .where("t.user_id = :userId", { userId })
    .andWhere("t.transaction_date >= :periodStart", { periodStart })
    .andWhere("t.transaction_date <= :periodEnd", { periodEnd })
    .andWhere("t.status != :void", { void: "VOID" })
    .andWhere(investmentLinkedSplitExclusion("s"))
    .andWhere(assetValueChangeExclusionSql("t", "s"))
    .andWhere(
      `((${splitUncategorized}) OR (${categoryTypeIs("fc", "expense")} AND NOT (s.category_id = ANY(CAST(:floatClaimed AS uuid[])))))`,
      { floatClaimed: claimed },
    )
    .groupBy("s.category_id")
    .addGroupBy("t.currency_code")
    .addGroupBy("t.transaction_date");
  if (paceThrough) splitQb.addSelect("SUM(-LEAST(s.amount, 0))", "purchases");
  rows.push(...(await scoped(splitQb).getRawMany()));

  // The categorized charges of investment transactions, as a line of their
  // category would read them (docs/specs/investment-charges.md section 9.3).
  const postingParams: unknown[] = [
    userId,
    periodStart,
    periodEnd,
    claimed,
    currency,
  ];
  if (excludedAccountIds.length > 0) postingParams.push(excludedAccountIds);
  const postingRows: SpendingRow[] = await transactionsRepository.manager.query(
    `SELECT p.category_id::text AS key,
              p.currency_code AS "currencyCode",
              TO_CHAR(p.transaction_date, 'YYYY-MM-DD') AS "txDate",
              COALESCE(SUM(p.amount), 0) AS total,
              SUM(-LEAST(p.amount, 0)) AS purchases,
              SUM(-p.amount) FILTER (WHERE p.basis_charge) AS trading,
              CASE WHEN p.currency_code <> $5 THEN p.original_currency_code END AS fx_original_currency,
              CASE WHEN p.currency_code <> $5 THEN p.exchange_rate END AS fx_exchange_rate
         FROM ${investmentCategoryPostingsSql()} p
         JOIN categories fc ON fc.id = p.category_id
        WHERE ${postingFilterSql("p", {
          user: "$1",
          from: "$2",
          to: "$3",
          ...(excludedAccountIds.length > 0
            ? { excludedAccountIds: "$6" }
            : {}),
        })}
          AND ${categoryTypeIs("fc", "expense")}
          AND NOT (p.category_id = ANY($4::uuid[]))
        GROUP BY p.category_id, p.currency_code, p.transaction_date,
                 fx_original_currency, fx_exchange_rate`,
    postingParams,
  );
  rows.push(...postingRows);
  return rows;
}

/** One category's part of the float line's actual. */
export interface FloatBreakdownRow {
  /** `null` for the postings with no category. */
  categoryId: string | null;
  /** `"Parent: Child"` as a line names its category; `null` with no category. */
  categoryName: string | null;
  /**
   * Signed net spending, as the float line's `spent` reads it; `null` when a
   * row in the category had no rate (the figure is unknown, not small).
   */
  spent: number | null;
  /** The converted part of an unknown `spent`; absent when `spent` is known. */
  knownSpent?: number;
  /** The pairs with no rate behind an unknown `spent`. */
  missingRatePairs?: string[];
}

/**
 * The float's figure by category, largest spending first, leaving out the
 * categories that net to zero. A category with a row that had no rate is kept
 * whatever its known part, with `spent: null` and the pairs named, and sorts
 * last. While every row is known, the rows sum to the float line's `spent`,
 * because each is the negated known subtotal its rows folded to
 * (`CategorySpending.floatBreakdown`).
 */
export function floatBreakdownRows(
  breakdown: ReadonlyMap<string, number> | undefined,
  categoryNames: ReadonlyMap<string, string>,
  missingPairs: ReadonlyMap<string, string[]> = new Map(),
): FloatBreakdownRow[] {
  if (!breakdown) return [];
  const rows: FloatBreakdownRow[] = [];
  for (const [key, net] of breakdown) {
    const pairs = missingPairs.get(key);
    if (net === 0 && pairs === undefined) continue;
    const uncategorized = key === UNCATEGORIZED_FLOAT_KEY;
    // `0 - net` rather than `-net`: a known zero part is 0, never -0.
    const knownSpent = 0 - net;
    rows.push({
      categoryId: uncategorized ? null : key,
      categoryName: uncategorized ? null : (categoryNames.get(key) ?? null),
      ...(pairs === undefined
        ? { spent: knownSpent }
        : { spent: null, knownSpent, missingRatePairs: pairs }),
    });
  }
  return rows.sort((a, b) => {
    if (a.spent === null || b.spent === null) {
      return a.spent === null ? (b.spent === null ? 0 : 1) : -1;
    }
    return b.spent - a.spent;
  });
}

/**
 * The names of the categories in a float breakdown, as `resolveCategoryName`
 * writes a line's ("Parent: Child"). `manager` is the caller's scoped
 * transaction's.
 */
export async function readFloatCategoryNames(
  manager: { query: (sql: string, params: unknown[]) => Promise<unknown> },
  userId: string,
  breakdown: ReadonlyMap<string, number> | undefined,
): Promise<Map<string, string>> {
  const ids = [...(breakdown?.keys() ?? [])].filter(
    (key) => key !== UNCATEGORIZED_FLOAT_KEY,
  );
  if (ids.length === 0) return new Map();
  const rows = (await manager.query(
    `SELECT c.id::text AS id, c.name, p.name AS "parentName"
       FROM categories c
       LEFT JOIN categories p ON p.id = c.parent_id
      WHERE c.user_id = $1 AND c.id = ANY($2::uuid[])`,
    [userId, ids],
  )) as Array<{ id: string; name: string; parentName: string | null }>;
  return new Map(
    rows.map((row) => [
      row.id,
      row.parentName ? `${row.parentName}: ${row.name}` : row.name,
    ]),
  );
}

/**
 * Of `categoryIds`, the person's Expense categories whose rows the float can
 * count (spec section 3, rule 2): never an account's asset valuation
 * category, whose postings are revaluations no line counts
 * (`assetValueChangeExclusionSql`). `manager` is the caller's scoped
 * transaction's.
 */
export async function readExpenseCategoryIds(
  manager: { query: (sql: string, params: unknown[]) => Promise<unknown> },
  userId: string,
  categoryIds: readonly string[],
): Promise<Set<string>> {
  if (categoryIds.length === 0) return new Set();
  const rows = (await manager.query(
    `SELECT c.id::text AS id FROM categories c
      WHERE c.user_id = $1 AND c.id = ANY($2::uuid[])
        AND ${categoryTypeIs("c", "expense")}
        AND NOT EXISTS (
          SELECT 1 FROM accounts ax
           WHERE ax.user_id = c.user_id AND ax.asset_category_id = c.id
        )`,
    [userId, [...categoryIds]],
  )) as Array<{ id: string }>;
  return new Set(rows.map((row) => row.id));
}

/**
 * The alert thresholds a new float line is written with: the request's, or
 * the column defaults when it names none. One place for both writers (the
 * add route and the wizard's apply).
 */
export function floatAlertThresholds(dto: {
  alertWarnPercent?: number;
  alertCriticalPercent?: number;
}): { alertWarnPercent?: number; alertCriticalPercent?: number } {
  return {
    ...(dto.alertWarnPercent !== undefined
      ? { alertWarnPercent: dto.alertWarnPercent }
      : {}),
    ...(dto.alertCriticalPercent !== undefined
      ? { alertCriticalPercent: dto.alertCriticalPercent }
      : {}),
  };
}
