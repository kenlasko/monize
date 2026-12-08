import { EntityManager } from "typeorm";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { BudgetCategory } from "./entities/budget-category.entity";
import {
  getMonthEndYMD,
  localDateForColumn,
  todayYMD,
} from "../common/date-utils";
import {
  queryCategorySpendingBuckets,
  resolveCategorySpentAggregate,
} from "./budget-spending.util";
import { FxAggregate } from "../common/fx-aggregate";

/** What a per-month spending sweep knows, and what it could not convert. */
export interface MonthlyCategorySpent {
  /**
   * categoryId -> calendar month (1-12) -> net spent in the budget currency,
   * unrounded: a caller reads it once at its own places (INV-REPORT-005).
   */
  byCategory: Map<string, Map<number, number>>;
  /** Categories with a month that had a row with no rate: a subtotal. */
  incompleteCategoryIds: Set<string>;
  /** `"JPY->CAD"` for each pair with no admissible rate, sorted. */
  missingRatePairs: string[];
}

/**
 * Net spent per category per calendar month over the 12 complete months before
 * `today`'s, through `queryCategorySpendingBuckets` so the figure is the budget page's
 * own: signed net within the category, converted into the budget's currency,
 * the budget's excluded accounts left out, and a row with no rate reported
 * rather than added unconverted. A category with no row in a month has no entry
 * for it. One query on the caller's scoped manager. A float line has no
 * category history of its own and is left out (docs/specs/budget-float-line.md
 * section 12), so its reads never run here.
 */
export async function queryMonthlyCategorySpent(
  m: EntityManager,
  userId: string,
  budgetCategories: BudgetCategory[],
  // The user's day (request or cron-context zone), never the server's.
  today: Date = localDateForColumn(todayYMD()),
): Promise<MonthlyCategorySpent> {
  const aggregates = new Map<string, Map<number, FxAggregate>>();
  const incompleteCategoryIds = new Set<string>();
  const pairs = new Set<string>();

  // The 12 complete months before this one, in one query bucketed by month:
  // each calendar month once, and the partial current month never doubles the
  // same month a year ago.
  const first = new Date(today.getFullYear(), today.getMonth() - 12, 1);
  const last = new Date(today.getFullYear(), today.getMonth(), 0);
  const { buckets } = await queryCategorySpendingBuckets(
    m.getRepository(Transaction),
    m.getRepository(TransactionSplit),
    userId,
    budgetCategories.filter((bc) => bc.isFloat !== true),
    `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, "0")}-01`,
    getMonthEndYMD(last.getFullYear(), last.getMonth() + 1),
    (txDate) => txDate.slice(0, 7),
  );
  for (let back = 12; back >= 1; back--) {
    const d = new Date(today.getFullYear(), today.getMonth() - back, 1);
    const year = d.getFullYear();
    const month = d.getMonth() + 1;
    const spending = buckets.get(`${year}-${String(month).padStart(2, "0")}`);
    if (!spending) continue;
    for (const pair of spending.missingRatePairs) pairs.add(pair);

    for (const bc of budgetCategories) {
      const catId = bc.categoryId;
      if (!catId) continue;
      const incomplete = spending.incompleteCategoryIds.has(catId);
      if (!spending.spendingMap.has(catId) && !incomplete) continue;
      if (incomplete) incompleteCategoryIds.add(catId);
      const monthMap = aggregates.get(catId) ?? new Map<number, FxAggregate>();
      aggregates.set(catId, monthMap);
      const monthAgg = monthMap.get(month) ?? new FxAggregate();
      monthAgg.merge(resolveCategorySpentAggregate(bc, spending));
      monthMap.set(month, monthAgg);
    }
  }

  // Each month's lines folded exactly, then handed over unrounded.
  const byCategory = new Map<string, Map<number, number>>();
  for (const [catId, months] of aggregates) {
    byCategory.set(
      catId,
      new Map(
        [...months].map(([month, agg]) => [month, agg.unroundedSubtotal]),
      ),
    );
  }

  return {
    byCategory,
    incompleteCategoryIds,
    missingRatePairs: [...pairs].sort(),
  };
}
