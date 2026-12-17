import { Injectable, Logger } from "@nestjs/common";
import { Between, DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { Budget } from "./entities/budget.entity";
import { BudgetPeriod, PeriodStatus } from "./entities/budget-period.entity";
import { formatMonthKey } from "../common/date-utils";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { BudgetsService } from "./budgets.service";
import {
  BudgetTrendPoint,
  CategoryTrendSeries,
} from "./budget-reports.service";
import { roundToDecimals, sumMoney } from "../common/round.util";
import { reportFigure, reportPlacesOf } from "../common/report-figure";
import {
  CategorySpending,
  categoryExpenseActual,
  queryCategorySpending,
  queryCategorySpendingBuckets,
  aggregateOf,
  exactAggregate,
  resolveCategorySpentAggregate,
} from "./budget-spending.util";
import { FxAggregate } from "../common/fx-aggregate";
import { lineSpendingKey } from "./budget-float-spending.util";
import { linePlanForMonth } from "./budget-month-plan.util";
import { BudgetCategory } from "./entities/budget-category.entity";
import {
  BudgetReportMonthsQuery,
  BudgetReportWindow,
  namesReportWindow,
  periodInWindow,
  resolveBudgetReportWindow,
  trailingWindow,
  windowEndYMD,
  windowMonthKeys,
  windowStartYMD,
} from "./budget-report-window";

/** One month of a category's figures before they are rounded for the reader. */
export interface CategoryTrendFigure {
  monthKey: string;
  budgeted: number;
  /** A closed period's frozen actual, or `actualAggregate`'s money reading. */
  actual: number;
  /**
   * A month read live: the line's exact actual, which a figure over it reads
   * once rather than rounding `actual` again (INV-REPORT-005).
   */
  actualAggregate?: FxAggregate;
  valuationComplete?: boolean;
  missingRatePairs?: string[];
}

/**
 * A category's unrounded monthly figures: what `getCategoryTrend` rounds once
 * per month, and what a figure over several months folds before its own
 * single rounding (`docs/specs/report-rounding-and-aggregation.md` rule 2).
 */
export interface CategoryTrendFigures {
  categoryId: string;
  categoryName: string;
  /** The budget line the figures belong to, for its group. */
  budgetCategoryId: string | null;
  data: CategoryTrendFigure[];
}

/**
 * Whether one category's figure in `spending` is complete and, when it is not,
 * the pairs with no rate, so the reader learns what to add.
 */
function lineCompleteness(
  spending: CategorySpending,
  categoryId: string,
): { valuationComplete: boolean; missingRatePairs: string[] } {
  const complete = !spending.incompleteCategoryIds.has(categoryId);
  return {
    valuationComplete: complete,
    missingRatePairs: complete ? [] : spending.missingRatePairs,
  };
}

/** A point's actual as an aggregate: its live aggregate, or its frozen figure. */
export function trendActualAggregate(point: CategoryTrendFigure): FxAggregate {
  return point.actualAggregate ?? exactAggregate(point.actual);
}

/**
 * A trend point's actual, variance and percentage, each worked out from the
 * exact actual and read once at `places` (INV-REPORT-005): the actual is
 * never its four-place reading rounded again.
 */
function trendFigures(
  actual: FxAggregate,
  budgeted: number,
  places: number,
): { actual: number; variance: number; percentUsed: number } {
  return {
    actual: actual.knownSubtotalAt(places),
    variance: FxAggregate.difference(
      actual,
      exactAggregate(budgeted),
    ).knownSubtotalAt(places),
    percentUsed:
      budgeted > 0
        ? roundToDecimals((actual.unroundedSubtotal / budgeted) * 100, 2)
        : 0,
  };
}

/** Signed expense actual plus outgoing transfer funding for one period. */
function netExpenseActual(
  lines: readonly BudgetCategory[],
  spending: CategorySpending,
): { actual: FxAggregate; complete: boolean } {
  // The float's figure is keyed like a category's (FLOAT_SPENDING_KEY).
  const categoryIds = new Set(
    lines
      .filter((bc) => !bc.isTransfer && lineSpendingKey(bc) !== null)
      .map((bc) => lineSpendingKey(bc) as string),
  );
  const destinations = new Set(
    lines
      .filter((bc) => bc.isTransfer && bc.transferAccountId && !bc.isIncome)
      .map((bc) => bc.transferAccountId as string),
  );
  // Each part folds as its aggregate (an expense category's net negated) and
  // the period's actual is read once, by the caller (INV-REPORT-005).
  const net = new FxAggregate();
  for (const id of categoryIds) {
    net.mergeNegated(
      aggregateOf(spending.spendingAggregates, spending.spendingMap, id),
    );
  }
  for (const id of destinations) {
    net.merge(
      aggregateOf(
        spending.transferSpendingAggregates,
        spending.transferSpendingMap,
        id,
      ),
    );
  }
  const complete =
    ![...categoryIds].some((id) => spending.incompleteCategoryIds.has(id)) &&
    ![...destinations].some((id) =>
      spending.incompleteTransferAccountIds.has(id),
    );
  return { actual: net, complete };
}

@Injectable()
export class BudgetTrendReportsService {
  private readonly logger = new Logger(BudgetTrendReportsService.name);

  constructor(
    private dataSource: DataSource,
    private budgetsService: BudgetsService,
  ) {}

  /**
   * Budget against actual per month. With `query` naming a window
   * (`startMonth`/`endMonth`) the months are that window's; otherwise the
   * newest `months` closed periods plus the open one, as before.
   */
  async getTrend(
    userId: string,
    budgetId: string,
    months: number,
    query?: BudgetReportMonthsQuery,
  ): Promise<BudgetTrendPoint[]> {
    const budget = await this.budgetsService.findOne(userId, budgetId);
    // Each figure leaves rounded once at the budget currency's places
    // (docs/specs/report-rounding-and-aggregation.md section 6).
    const places = await reportPlacesOf(this.dataSource, budget.currencyCode);
    const window = namesReportWindow(query)
      ? await resolveBudgetReportWindow(this.dataSource, budget, query)
      : null;

    const periods = window
      ? await this.getClosedPeriodsIn(budget.id, window)
      : await this.getClosedPeriods(budget.id, months);

    // No closed period at all: the trend comes from the transactions. A
    // window that only misses the budget's closed periods keeps to them.
    if (
      periods.length === 0 &&
      (window === null || !(await this.hasClosedPeriod(budget.id)))
    ) {
      return this.computeLiveTrendFromTransactions(
        userId,
        budget,
        windowMonthKeys(window ?? trailingWindow(months)),
        places,
      );
    }

    const result: BudgetTrendPoint[] = periods.map((period) => {
      const budgeted = Number(period.totalBudgeted) || 0;
      const actual = Number(period.actualExpenses) || 0;
      const variance = actual - budgeted;
      const percentUsed =
        budgeted > 0 ? roundToDecimals((actual / budgeted) * 100, 2) : 0;

      return {
        monthKey: this.formatPeriodMonthKey(period.periodStart),
        budgeted: reportFigure(budgeted, places),
        actual: reportFigure(actual, places),
        variance: reportFigure(variance, places),
        percentUsed,
      };
    });

    // Add current open period if it exists
    const currentPeriod = await this.getCurrentOpenPeriod(budget.id);
    if (
      currentPeriod &&
      (window === null || periodInWindow(currentPeriod.periodStart, window))
    ) {
      const expenseLines = (budget.categories || []).filter(
        (bc) => !bc.isIncome,
      );
      const currentSpending = await this.periodSpending(
        userId,
        expenseLines,
        currentPeriod,
      );
      const current = netExpenseActual(expenseLines, currentSpending);
      const budgeted = Number(currentPeriod.totalBudgeted) || 0;

      result.push({
        monthKey: this.formatPeriodMonthKey(currentPeriod.periodStart),
        budgeted: reportFigure(budgeted, places),
        ...trendFigures(current.actual, budgeted, places),
        valuationComplete: current.complete,
        missingRatePairs: current.complete
          ? []
          : currentSpending.missingRatePairs,
      });
    }

    return result;
  }

  async getCategoryTrend(
    userId: string,
    budgetId: string,
    months: number,
    categoryIds?: string[],
    query?: BudgetReportMonthsQuery,
  ): Promise<CategoryTrendSeries[]> {
    const budget = await this.budgetsService.findOne(userId, budgetId);
    const places = await reportPlacesOf(this.dataSource, budget.currencyCode);
    const figures = await this.getCategoryTrendFigures(
      userId,
      budget,
      months,
      categoryIds,
      query,
    );
    // Each month's figure is rounded once, here, at the budget's places.
    return figures.map((series) => ({
      categoryId: series.categoryId,
      categoryName: series.categoryName,
      data: series.data.map((point) => {
        const { budgeted } = point;
        return {
          monthKey: point.monthKey,
          budgeted: reportFigure(budgeted, places),
          ...trendFigures(trendActualAggregate(point), budgeted, places),
          ...(point.valuationComplete === undefined
            ? {}
            : {
                valuationComplete: point.valuationComplete,
                missingRatePairs: point.missingRatePairs ?? [],
              }),
        };
      }),
    }));
  }

  /**
   * Each expense category's unrounded budget and actual per month: the
   * budget's stored periods (the newest `months`, or those in the window
   * `query` names), an open period read live; with no stored period at all,
   * the budget's lines against each month's transactions.
   */
  async getCategoryTrendFigures(
    userId: string,
    budget: Budget,
    months: number,
    categoryIds?: string[],
    query?: BudgetReportMonthsQuery,
  ): Promise<CategoryTrendFigures[]> {
    const window = namesReportWindow(query)
      ? await resolveBudgetReportWindow(this.dataSource, budget, query)
      : null;
    const relations = [
      "periodCategories",
      "periodCategories.budgetCategory",
      "periodCategories.category",
      "periodCategories.category.parent",
    ];

    // The newest `months` periods, read newest first so `take` keeps the
    // latest rather than the earliest, then put back in calendar order; or
    // every period the window holds.
    const periods = window
      ? await withScopedDb(this.dataSource, (m) =>
          m.getRepository(BudgetPeriod).find({
            where: {
              budgetId: budget.id,
              periodStart: Between(
                windowStartYMD(window),
                windowEndYMD(window),
              ),
            },
            order: { periodStart: "ASC" },
            relations,
          }),
        )
      : [
          ...(await withScopedDb(this.dataSource, (m) =>
            m.getRepository(BudgetPeriod).find({
              where: { budgetId: budget.id },
              order: { periodStart: "DESC" },
              take: months,
              relations,
            }),
          )),
        ].reverse();

    if (periods.length === 0) {
      // A window that only misses the budget's stored periods keeps to them.
      if (window && (await this.hasAnyPeriod(budget.id))) return [];
      return this.computeLiveCategoryTrend(
        userId,
        budget,
        windowMonthKeys(window ?? trailingWindow(months)),
        categoryIds,
      );
    }

    // Build a map of category series
    const seriesMap = new Map<string, CategoryTrendFigures>();
    const expenseLines = (budget.categories || []).filter(
      (bc) => !bc.isIncome && !bc.isTransfer && bc.categoryId !== null,
    );

    for (const period of periods) {
      const periodMonthKey = this.formatPeriodMonthKey(period.periodStart);
      const cats = period.periodCategories || [];
      // An open period has no frozen actuals: one converted read for it.
      const openSpending =
        period.status === PeriodStatus.OPEN
          ? await this.periodSpending(userId, expenseLines, period)
          : null;

      for (const pc of cats) {
        const catId = pc.categoryId;
        if (!catId) continue;

        // Filter by requested category IDs if specified
        if (
          categoryIds &&
          categoryIds.length > 0 &&
          !categoryIds.includes(catId)
        ) {
          continue;
        }

        // Skip income categories
        if (pc.budgetCategory?.isIncome) continue;

        const cat = pc.category;
        const categoryName = cat
          ? cat.parent
            ? `${cat.parent.name}: ${cat.name}`
            : cat.name
          : "Uncategorized";

        if (!seriesMap.has(catId)) {
          seriesMap.set(catId, {
            categoryId: catId,
            categoryName,
            budgetCategoryId:
              pc.budgetCategory?.id ?? pc.budgetCategoryId ?? null,
            data: [],
          });
        }

        const budgeted = Number(pc.budgetedAmount) || 0;
        let actual = Number(pc.actualAmount) || 0;
        let actualAggregate: FxAggregate | undefined;
        // A closed period's frozen actual carries no completeness either way.
        let completeness:
          | { valuationComplete: boolean; missingRatePairs: string[] }
          | undefined;

        if (openSpending) {
          actualAggregate = new FxAggregate();
          actualAggregate.mergeNegated(
            aggregateOf(
              openSpending.spendingAggregates,
              openSpending.spendingMap,
              catId,
            ),
          );
          actual = categoryExpenseActual(openSpending.spendingMap, catId);
          completeness = lineCompleteness(openSpending, catId);
        }

        seriesMap.get(catId)!.data.push({
          monthKey: periodMonthKey,
          budgeted,
          actual,
          ...(actualAggregate ? { actualAggregate } : {}),
          ...(completeness ?? {}),
        });
      }
    }

    return Array.from(seriesMap.values());
  }

  // --- Private helpers ---

  private async getClosedPeriods(
    budgetId: string,
    months: number,
  ): Promise<BudgetPeriod[]> {
    // Newest first so `take` keeps the latest closed periods, then returned
    // in calendar order.
    const newestFirst = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(BudgetPeriod).find({
        where: { budgetId, status: PeriodStatus.CLOSED },
        order: { periodStart: "DESC" },
        take: months,
      }),
    );
    return [...newestFirst].reverse();
  }

  /** The closed periods starting in `window`, in calendar order. */
  private async getClosedPeriodsIn(
    budgetId: string,
    window: BudgetReportWindow,
  ): Promise<BudgetPeriod[]> {
    return withScopedDb(this.dataSource, (m) =>
      m.getRepository(BudgetPeriod).find({
        where: {
          budgetId,
          status: PeriodStatus.CLOSED,
          periodStart: Between(windowStartYMD(window), windowEndYMD(window)),
        },
        order: { periodStart: "ASC" },
      }),
    );
  }

  private async hasClosedPeriod(budgetId: string): Promise<boolean> {
    const row = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(BudgetPeriod).findOne({
        where: { budgetId, status: PeriodStatus.CLOSED },
      }),
    );
    return row !== null;
  }

  private async hasAnyPeriod(budgetId: string): Promise<boolean> {
    const row = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(BudgetPeriod).findOne({ where: { budgetId } }),
    );
    return row !== null;
  }

  private async getCurrentOpenPeriod(
    budgetId: string,
  ): Promise<BudgetPeriod | null> {
    return withScopedDb(this.dataSource, (m) =>
      m.getRepository(BudgetPeriod).findOne({
        where: { budgetId, status: PeriodStatus.OPEN },
      }),
    );
  }

  /**
   * One period's actuals for `lines` through `queryCategorySpending`, the
   * budget page's own read: converted into the budget's currency at each
   * row's own rate or date, the budget's excluded accounts left out. Before
   * issue #2155 these sums added raw amounts across currencies.
   */
  private periodSpending(
    userId: string,
    lines: BudgetCategory[],
    period: BudgetPeriod,
  ): Promise<CategorySpending> {
    return withScopedDb(this.dataSource, (m) =>
      queryCategorySpending(
        m.getRepository(Transaction),
        m.getRepository(TransactionSplit),
        userId,
        lines,
        period.periodStart,
        period.periodEnd,
      ),
    );
  }

  /** `lines`' actuals over a window, bucketed by `YYYY-MM`. */
  private async monthlySpending(
    userId: string,
    lines: BudgetCategory[],
    rangeStart: string,
    rangeEnd: string,
  ): Promise<Map<string, CategorySpending>> {
    const { buckets } = await withScopedDb(this.dataSource, (m) =>
      queryCategorySpendingBuckets(
        m.getRepository(Transaction),
        m.getRepository(TransactionSplit),
        userId,
        lines,
        rangeStart,
        rangeEnd,
        (txDate) => txDate.slice(0, 7),
      ),
    );
    return buckets;
  }

  private async computeLiveCategoryTrend(
    userId: string,
    budget: Budget,
    monthKeys: readonly string[],
    categoryIds?: string[],
  ): Promise<CategoryTrendFigures[]> {
    const expenseCategories = (budget.categories || []).filter(
      (bc) => !bc.isIncome && !bc.isTransfer && bc.categoryId,
    );

    const filtered =
      categoryIds && categoryIds.length > 0
        ? expenseCategories.filter((bc) =>
            categoryIds.includes(bc.categoryId as string),
          )
        : expenseCategories;

    if (filtered.length === 0 || monthKeys.length === 0) return [];

    // One converted read over the window, bucketed by month.
    const byMonth = await this.monthlySpending(
      userId,
      filtered,
      `${monthKeys[0]}-01`,
      windowEndYMD({
        startMonth: monthKeys[0],
        endMonth: monthKeys[monthKeys.length - 1],
      }),
    );

    // Build series
    const seriesMap = new Map<string, CategoryTrendFigures>();

    for (const bc of filtered) {
      const catId = bc.categoryId as string;
      const cat = bc.category;
      const categoryName = cat
        ? cat.parent
          ? `${cat.parent.name}: ${cat.name}`
          : cat.name
        : "Uncategorized";

      const data: CategoryTrendFigure[] = [];

      for (const monthKey of monthKeys) {
        const budgeted = linePlanForMonth(budget, bc, monthKey);
        const spending = byMonth.get(monthKey);
        const actualAggregate = spending
          ? resolveCategorySpentAggregate(bc, spending)
          : new FxAggregate();

        data.push({
          monthKey,
          budgeted,
          actual: actualAggregate.knownSubtotal,
          actualAggregate,
          ...(spending
            ? lineCompleteness(spending, catId)
            : { valuationComplete: true, missingRatePairs: [] }),
        });
      }

      seriesMap.set(catId, {
        categoryId: catId,
        categoryName,
        budgetCategoryId: bc.id,
        data,
      });
    }

    return Array.from(seriesMap.values());
  }

  private async computeLiveTrendFromTransactions(
    userId: string,
    budget: Budget,
    monthKeys: readonly string[],
    places: number,
  ): Promise<BudgetTrendPoint[]> {
    // When no closed periods exist, compute trend from transaction data
    const categories = (budget.categories || []).filter((bc) => !bc.isIncome);
    const categoryIds = categories
      .filter((bc) => bc.categoryId !== null && !bc.isTransfer)
      .map((bc) => bc.categoryId as string);

    const transferAccountIds = categories
      .filter((bc) => bc.isTransfer && bc.transferAccountId)
      .map((bc) => bc.transferAccountId as string);

    if (
      categoryIds.length === 0 &&
      transferAccountIds.length === 0 &&
      !categories.some((bc) => bc.isFloat)
    ) {
      return [];
    }
    if (monthKeys.length === 0) return [];

    // One converted read over the window, bucketed by month.
    const byMonth = await this.monthlySpending(
      userId,
      categories,
      `${monthKeys[0]}-01`,
      windowEndYMD({
        startMonth: monthKeys[0],
        endMonth: monthKeys[monthKeys.length - 1],
      }),
    );

    // Build result from aggregated monthly data
    const result: BudgetTrendPoint[] = [];

    for (const monthKey of monthKeys) {
      // Each line's plan for this month (INV-BUDGET-007).
      const totalBudgeted = sumMoney(
        categories.map((bc) => linePlanForMonth(budget, bc, monthKey)),
      );
      const spending = byMonth.get(monthKey);
      const { actual, complete } = spending
        ? netExpenseActual(categories, spending)
        : { actual: new FxAggregate(), complete: true };

      result.push({
        monthKey,
        budgeted: reportFigure(totalBudgeted, places),
        ...trendFigures(actual, totalBudgeted, places),
        valuationComplete: complete,
        missingRatePairs:
          complete || !spending ? [] : spending.missingRatePairs,
      });
    }

    return result;
  }

  private formatPeriodMonthKey(periodStart: string): string {
    const parts = periodStart.split("-");
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    return formatMonthKey(year, month);
  }
}
