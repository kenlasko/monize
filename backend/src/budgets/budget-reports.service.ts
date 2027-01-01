import { Injectable, Logger } from "@nestjs/common";
import { BudgetTrendReportsService } from "./budget-trend-reports.service";
import { BudgetHealthReportsService } from "./budget-health-reports.service";
import { BudgetActivityReportsService } from "./budget-activity-reports.service";
import { BudgetBucketReportsService } from "./budget-bucket-reports.service";
import type { BudgetBucketStatusResult } from "./budget-bucket-reports.service";
import {
  BudgetsService,
  lineFiguresKnown,
  lineUnknownPairs,
} from "./budgets.service";
import { Budget, BudgetStrategy } from "./entities/budget.entity";
import { BudgetPeriod } from "./entities/budget-period.entity";
import { BudgetPeriodService } from "./budget-period.service";
import {
  getCurrentMonthPeriodDates,
  getPreviousMonthPeriodDates,
  parsePeriodFromYYYYMM,
} from "./budget-date.utils";
import type { BudgetReportMonthsQuery } from "./budget-report-window";

export interface BudgetTrendPoint {
  monthKey: string;
  budgeted: number;
  actual: number;
  variance: number;
  percentUsed: number;
  /**
   * `false` when a row of a live month had no rate to the budget currency:
   * `actual` is then the converted part. Absent on a closed period, whose
   * frozen actuals carry no completeness (residual of A26-H12).
   */
  valuationComplete?: boolean;
  /**
   * `"JPY->CAD"` for each pair with no rate behind a partial figure; empty
   * while complete, absent where `valuationComplete` is.
   */
  missingRatePairs?: string[];
}

export interface CategoryTrendPoint {
  monthKey: string;
  categoryId: string;
  categoryName: string;
  budgeted: number;
  actual: number;
  variance: number;
  percentUsed: number;
}

export interface CategoryTrendSeries {
  categoryId: string;
  categoryName: string;
  data: Array<{
    monthKey: string;
    budgeted: number;
    actual: number;
    variance: number;
    percentUsed: number;
    /** As `BudgetTrendPoint.valuationComplete` and `missingRatePairs`. */
    valuationComplete?: boolean;
    missingRatePairs?: string[];
  }>;
}

export interface HealthScoreResult {
  /**
   * `null` while a row had no rate to the budget currency (`valuationComplete`
   * is `false`): a score over partial spending would read as a measurement.
   */
  score: number | null;
  label: string | null;
  valuationComplete: boolean;
  /** `"JPY->CAD"` for each pair with no rate behind an unknown score. */
  missingRatePairs: string[];
  /**
   * `false` when nothing was budgeted in the window asked for (a period before
   * the budget began): there is nothing to score, so `score` is `null` rather
   * than the untouched base of 100. Absent on the current-period score.
   */
  budgetedInPeriod?: boolean;
  breakdown: {
    baseScore: number;
    overBudgetDeductions: number;
    underBudgetBonus: number;
    trendBonus: number;
    essentialWeightPenalty: number;
  };
  categoryScores: Array<{
    categoryId: string;
    categoryName: string;
    percentUsed: number;
    impact: number;
    categoryGroup: string | null;
    /** The group scored by: `categoryGroup`, else the category's mark's. */
    effectiveCategoryGroup: string | null;
    /** The float line: the client names it in the reader's language. */
    isFloat?: true;
  }>;
}

export interface SeasonalPattern {
  categoryId: string;
  categoryName: string;
  monthlyAverages: Array<{
    month: number;
    monthName: string;
    average: number;
  }>;
  highMonths: number[];
  typicalMonthlySpend: number;
  /** `false` when a row had no rate to the budget currency: figures are subtotals. */
  valuationComplete: boolean;
}

export interface FlexGroupStatusResult {
  groupName: string;
  totalBudgeted: number;
  /** `null` when a member line had a row with no rate; `knownTotalSpent` is then the converted part. */
  totalSpent: number | null;
  knownTotalSpent: number;
  /** `null` while `totalSpent` is unknown or the budget derives from income with no rate. */
  remaining: number | null;
  percentUsed: number | null;
  /** The group's spent total is known (every member line's `valuationComplete`). */
  valuationComplete: boolean;
  /** `false`: a member line's budget derives from income with no rate. */
  budgetedComplete: boolean;
  /** `"JPY->CAD"` for each pair behind the withheld figures, spent and budgeted. */
  missingRatePairs: string[];
  categories: Array<{
    categoryId: string;
    categoryName: string;
    budgeted: number;
    spent: number;
    percentUsed: number;
    valuationComplete: boolean;
    budgetedComplete: boolean;
    missingRatePairs: string[];
  }>;
}

export interface SavingsRatePoint {
  /**
   * The month as structure (`YYYY-MM`), not as a label. A server-formatted
   * `Mmm YYYY` shipped English to every locale and, being a label, sorted
   * alphabetically at the client -- Apr, Aug, Dec, Feb... The client renders
   * this through its own date preference and orders on the key.
   */
  monthKey: string;
  income: number;
  expenses: number;
  savings: number;
  /** `null` while `valuationComplete` is `false`: a ratio of subtotals is not the rate. */
  savingsRate: number | null;
  /** `false` when a row of the month had no rate: the figures are subtotals. */
  valuationComplete: boolean;
}

export interface HealthScoreHistoryPoint {
  /** `YYYY-MM` -- see `SavingsRatePoint.monthKey`. */
  monthKey: string;
  score: number;
  label: string;
}

/** The float breakdown rows the assistant and MCP are given, largest first. */
const LLM_FLOAT_BREAKDOWN_ROWS = 10;

export interface LlmBudgetStatusResult {
  /**
   * The budget's float line (docs/specs/budget-float-line.md): its figure is
   * the spending no other line counts, whatever its category, so the model
   * never reads it as one category's. `spent` is `null` while a row had no
   * rate. Absent when the budget has no float.
   */
  floatLine?: {
    name: string;
    budgeted: number;
    spent: number | null;
    /** Uncategorized deposits left out of `spent`. */
    uncategorizedInflowsLeftOut: number;
    /**
     * The largest parts of `spent` by category; `category: null` is
     * uncategorized. `spent: null` is unknown (a row had no rate), with the
     * pairs that are missing; it is never zero.
     */
    breakdown: Array<{
      category: string | null;
      spent: number | null;
      missingRatePairs?: string[];
    }>;
  };
  /**
   * The lines whose figures also count their subcategories' spending, by the
   * name they carry below; absent when there are none.
   */
  categoriesIncludingSubcategories?: string[];
  budgetName: string;
  /** The budget's currency: every figure below is in it. */
  currencyCode: string;
  strategy: string;
  period: { start: string; end: string };
  totalBudgeted: number;
  /**
   * `null` when a row had no rate to the budget currency (`valuationComplete`
   * is `false`); `knownTotalSpent` is then the converted part, and
   * `remaining` and `percentUsed` are `null` too.
   */
  totalSpent: number | null;
  knownTotalSpent: number;
  valuationComplete: boolean;
  /**
   * `false` when an income-linked budget's income had a row with no rate:
   * `totalBudgeted` derives from its converted part, `remaining` and
   * `percentUsed` are `null`, and its percentage lines are in
   * `incompleteCategories`. `totalSpent` is not withheld by this.
   */
  budgetedComplete: boolean;
  /** The income's pairs behind an unknown budget. */
  budgetedMissingRatePairs: string[];
  /** `"JPY->CAD"` for each expense pair behind an unknown `totalSpent`. */
  missingRatePairs: string[];
  /** Total Budget Funding: `categoryIncome` plus `transferFunding`. */
  totalIncome: number | null;
  /**
   * Actual Income: the income lines on an Income or Expense category
   * (docs/specs/transfer-categories.md section 6.2). `null` (like
   * `totalIncome` and `transferFunding`) while an income row had no rate.
   */
  categoryIncome: number | null;
  /**
   * Transfer Funding: transfer income lines, income lines on a Transfer
   * category and the transfers in from outside the budget. Not income.
   */
  transferFunding: number | null;
  remaining: number | null;
  percentUsed: number | null;
  overBudgetCategories: Array<{
    category: string;
    /** The float line, whatever category name a reader may share with it. */
    isFloat?: true;
    budgeted: number;
    spent: number;
    percentUsed: number;
  }>;
  nearLimitCategories: Array<{
    category: string;
    /** The float line, whatever category name a reader may share with it. */
    isFloat?: true;
    budgeted: number;
    spent: number;
    remaining: number;
    percentUsed: number;
  }>;
  /**
   * Lines with a row that had no rate: left out of the two lists above, whose
   * thresholds a partial figure cannot answer. `knownSpent` is the converted
   * part.
   */
  incompleteCategories: Array<{
    category: string;
    /** The float line, whatever category name a reader may share with it. */
    isFloat?: true;
    budgeted: number;
    knownSpent: number;
    missingRatePairs: string[];
  }>;
  categoryCount: number;
  /**
   * Lines whose spent holds investment trading fees and taxes that are also
   * inside an investment's cost basis or realized gain
   * (`docs/specs/investment-charges.md` section 10); absent when none does.
   */
  tradingChargeCategories?: Array<{
    category: string;
    /** The float line, whatever category name a reader may share with it. */
    isFloat?: true;
    tradingCharges: number | null;
  }>;
  velocity?: {
    dailyBurnRate: number | null;
    /**
     * `null` when an upcoming bill's current amount could not be determined, so
     * "what is truly available" -- and therefore what is safe to spend per day
     * -- is unknown rather than larger (issue #1247). `upcomingBillsComplete`
     * says why; never read a null here as zero.
     */
    safeDailySpend: number | null;
    upcomingBillsComplete: boolean;
    /** `false`: spending had a row with no rate, so `safeDailySpend` is `null`. */
    spendingComplete: boolean;
    spendingMissingRatePairs: string[];
    /** `false`: the budget derives from income with no rate; the pace figures are `null`. */
    budgetedComplete: boolean;
    budgetedMissingRatePairs: string[];
    projectedTotal: number | null;
    projectedVariance: number | null;
    daysRemaining: number;
    projectionMissingRatePairs?: string[];
    paceStatus: "under" | "on_track" | "over" | null;
  };
  healthScore?: {
    /** `null` while spending is partial; `missingRatePairs` says why. */
    score: number | null;
    label: string | null;
    missingRatePairs?: string[];
  };
  /**
   * Present only for a BUCKET budget with at least one bucket; the current
   * period, taken verbatim from the bucket status service (INV-BUDGET-001).
   * `null` is "unknown" (a PERCENT target with no known income), never 0.
   */
  buckets?: Array<{
    name: string;
    targetType: string;
    targetValue: number;
    allocated: number | null;
    carriedIn: number;
    spent: number;
    available: number | null;
    percentUsed: number | null;
  }>;
  bucketIncome?: number | null;
  unallocated?: number | null;
}

export interface LlmBudgetStatusError {
  error: string;
  availableBudgets?: string[];
}

/** A closed period holds amounts recorded at its close or by a later recalculation (INV-BUDGET-009), and never stored FX coverage. */
function recordedBudgetStatus(budget: Budget, period: BudgetPeriod) {
  return {
    budgetName: budget.name,
    period: { start: period.periodStart, end: period.periodEnd },
    currencyCode: budget.currencyCode,
    valuationComplete: null,
    totalSpent: null,
    totalIncome: null,
    remaining: null,
    percentUsed: null,
    completenessNote:
      "Exchange-rate completeness was not recorded when this period closed.",
    recordedAtClose: {
      spent: Number(period.actualExpenses),
      funding: Number(period.actualIncome),
      categoryIncome: period.categoryIncome ?? null,
      transferFunding:
        period.transferFunding == null ? null : Number(period.transferFunding),
      budgeted: Number(period.totalBudgeted),
      categories: period.periodCategories.map((row) => ({
        categoryId: row.categoryId,
        name:
          row.budgetCategory?.transferAccount?.name ??
          row.category?.name ??
          null,
        actual: Number(row.actualAmount),
        effectiveBudget: Number(row.effectiveBudget),
      })),
      buckets: (period.periodBuckets ?? []).map((row) => ({
        name: row.bucketName,
        allocated: row.allocatedAmount,
        carriedIn: row.carryIn,
        spent: row.actualAmount,
        carriedOut: row.carryOut,
      })),
    },
  };
}

@Injectable()
export class BudgetReportsService {
  private readonly logger = new Logger(BudgetReportsService.name);

  constructor(
    private readonly trendReports: BudgetTrendReportsService,
    private readonly healthReports: BudgetHealthReportsService,
    private readonly activityReports: BudgetActivityReportsService,
    private readonly budgetsService: BudgetsService,
    private readonly bucketReports: BudgetBucketReportsService,
    private readonly periods: BudgetPeriodService,
  ) {}

  /**
   * The five period reports take the `months` form or, through `query`, a
   * window of calendar months (`startMonth`/`endMonth`), which wins.
   */
  getTrend(
    userId: string,
    budgetId: string,
    months: number,
    query?: BudgetReportMonthsQuery,
  ): Promise<BudgetTrendPoint[]> {
    return this.trendReports.getTrend(userId, budgetId, months, query);
  }

  getCategoryTrend(
    userId: string,
    budgetId: string,
    months: number,
    categoryIds?: string[],
    query?: BudgetReportMonthsQuery,
  ): Promise<CategoryTrendSeries[]> {
    return this.trendReports.getCategoryTrend(
      userId,
      budgetId,
      months,
      categoryIds,
      query,
    );
  }

  getHealthScore(
    userId: string,
    budgetId: string,
    query?: BudgetReportMonthsQuery,
  ): Promise<HealthScoreResult> {
    return this.healthReports.getHealthScore(userId, budgetId, query);
  }

  getHealthScoreHistory(
    userId: string,
    budgetId: string,
    months: number,
    query?: BudgetReportMonthsQuery,
  ): Promise<HealthScoreHistoryPoint[]> {
    return this.healthReports.getHealthScoreHistory(
      userId,
      budgetId,
      months,
      query,
    );
  }

  getSavingsRate(
    userId: string,
    budgetId: string,
    months: number,
    query?: BudgetReportMonthsQuery,
  ): Promise<SavingsRatePoint[]> {
    return this.healthReports.getSavingsRate(userId, budgetId, months, query);
  }

  getSeasonalPatterns(
    userId: string,
    budgetId: string,
  ): Promise<SeasonalPattern[]> {
    return this.activityReports.getSeasonalPatterns(userId, budgetId);
  }

  getDailySpending(
    userId: string,
    budgetId: string,
  ): Promise<Array<{ date: string; amount: number }>> {
    return this.activityReports.getDailySpending(userId, budgetId);
  }

  getFlexGroupStatus(
    userId: string,
    budgetId: string,
  ): Promise<FlexGroupStatusResult[]> {
    return this.activityReports.getFlexGroupStatus(userId, budgetId);
  }

  getBucketStatus(
    userId: string,
    budgetId: string,
  ): Promise<BudgetBucketStatusResult> {
    return this.bucketReports.getBucketStatus(userId, budgetId);
  }

  /**
   * Budget status shaped for LLM tools. Shared by the AI Assistant's
   * `get_budget_status` tool and the MCP server's matching tool so both
   * surfaces return the same data.
   *
   * Period accepts "CURRENT" (default), "PREVIOUS", or a specific YYYY-MM.
   * When `budgetName` is omitted, picks the first active budget; returns an
   * error payload when the named budget is not found.
   */
  async getLlmBudgetStatus(
    userId: string,
    period?: "CURRENT",
    budgetName?: string,
  ): Promise<LlmBudgetStatusResult | LlmBudgetStatusError>;
  async getLlmBudgetStatus(
    userId: string,
    period: string,
    budgetName?: string,
  ): Promise<
    | LlmBudgetStatusResult
    | ReturnType<typeof recordedBudgetStatus>
    | LlmBudgetStatusError
  >;
  async getLlmBudgetStatus(
    userId: string,
    period: string = "CURRENT",
    budgetName?: string,
  ) {
    const allBudgets = await this.budgetsService.findAll(userId);
    const activeBudgets = allBudgets.filter((b) => b.isActive);

    if (activeBudgets.length === 0) {
      return { error: "No active budgets found" };
    }

    const budget = budgetName
      ? activeBudgets.find(
          (b) => b.name.toLowerCase() === budgetName.toLowerCase(),
        )
      : activeBudgets[0];

    if (!budget) {
      return {
        error: `Budget "${budgetName}" not found`,
        availableBudgets: activeBudgets.map((b) => b.name),
      };
    }

    const { periodStart, periodEnd } = this.resolvePeriodDates(period);

    if (period === "PREVIOUS" || parsePeriodFromYYYYMM(period)) {
      const closed = await this.periods.findClosedMonth(
        userId,
        budget.id,
        periodStart,
      );
      if (closed) return recordedBudgetStatus(budget, closed);
      if (periodStart !== getCurrentMonthPeriodDates().periodStart) {
        return {
          error: `No closed budget period for ${periodStart.slice(0, 7)}`,
        };
      }
    }

    let summary: Awaited<ReturnType<BudgetsService["getSummary"]>>;
    try {
      summary = await this.budgetsService.getSummary(userId, budget.id);
    } catch (err) {
      this.logger.warn(
        `Failed to retrieve budget summary for ${budget.id}: ${err instanceof Error ? err.message : err}`,
      );
      return { error: "Failed to retrieve budget summary" };
    }

    let velocity: Awaited<ReturnType<BudgetsService["getVelocity"]>> | null;
    try {
      velocity = await this.budgetsService.getVelocity(userId, budget.id);
    } catch (err) {
      this.logger.warn(
        `Failed to compute budget velocity for ${budget.id}: ${err instanceof Error ? err.message : err}`,
      );
      velocity = null;
    }

    let healthScore: HealthScoreResult | null;
    try {
      healthScore = await this.getHealthScore(userId, budget.id);
    } catch (err) {
      this.logger.warn(
        `Failed to compute budget health score for ${budget.id}: ${err instanceof Error ? err.message : err}`,
      );
      healthScore = null;
    }

    let bucketStatus: BudgetBucketStatusResult | null = null;
    if (budget.strategy === BudgetStrategy.BUCKET) {
      try {
        bucketStatus = await this.bucketReports.getBucketStatus(
          userId,
          budget.id,
        );
      } catch (err) {
        this.logger.warn(
          `Failed to compute bucket status for ${budget.id}: ${err instanceof Error ? err.message : err}`,
        );
      }
    }

    const incompleteCategories = summary.categoryBreakdown
      .filter((c) => !c.isIncome && !lineFiguresKnown(c))
      .map((c) => ({
        category: c.categoryName,
        ...(c.isFloat ? { isFloat: true as const } : {}),
        budgeted: c.budgeted,
        knownSpent: c.spent,
        missingRatePairs: lineUnknownPairs(c),
      }));

    const overBudgetCategories = summary.categoryBreakdown
      .filter((c) => !c.isIncome && lineFiguresKnown(c) && c.remaining < 0)
      .map((c) => ({
        category: c.categoryName,
        ...(c.isFloat ? { isFloat: true as const } : {}),
        budgeted: c.budgeted,
        spent: c.spent,
        percentUsed: c.percentUsed,
      }));

    const nearLimitCategories = summary.categoryBreakdown
      .filter(
        (c) =>
          !c.isIncome &&
          lineFiguresKnown(c) &&
          c.remaining >= 0 &&
          c.percentUsed >= 80 &&
          c.percentUsed <= 100,
      )
      .map((c) => ({
        category: c.categoryName,
        ...(c.isFloat ? { isFloat: true as const } : {}),
        budgeted: c.budgeted,
        spent: c.spent,
        remaining: c.remaining,
        percentUsed: c.percentUsed,
      }));

    // The double view of spec section 10: a line's spent that holds
    // investment trading fees and taxes also inside an investment gain says
    // how much, so the model never adds the two.
    const tradingChargeCategories = summary.categoryBreakdown
      .filter((c) => c.tradingCharges !== undefined)
      .map((c) => ({
        category: c.categoryName,
        ...(c.isFloat ? { isFloat: true as const } : {}),
        tradingCharges: c.tradingCharges as number | null,
      }));

    // A line that includes its subcategories is named by its own category
    // alone; the model is told which, so it never reads the figure as that
    // category's rows only (INV-BUDGET-004).
    const categoriesIncludingSubcategories = summary.categoryBreakdown
      .filter((c) => c.includeSubcategories)
      .map((c) => c.categoryName);

    const floatRow = summary.categoryBreakdown.find((c) => c.isFloat);

    const result: LlmBudgetStatusResult = {
      ...(floatRow
        ? {
            floatLine: {
              name: floatRow.categoryName,
              budgeted: floatRow.budgeted,
              spent: floatRow.valuationComplete ? floatRow.spent : null,
              uncategorizedInflowsLeftOut: floatRow.floatSkippedInflows ?? 0,
              breakdown: (floatRow.floatBreakdown ?? [])
                .slice(0, LLM_FLOAT_BREAKDOWN_ROWS)
                .map((row) => ({
                  category: row.categoryName,
                  spent: row.spent,
                  ...(row.missingRatePairs
                    ? { missingRatePairs: row.missingRatePairs }
                    : {}),
                })),
            },
          }
        : {}),
      ...(tradingChargeCategories.length > 0
        ? { tradingChargeCategories }
        : {}),
      ...(categoriesIncludingSubcategories.length > 0
        ? { categoriesIncludingSubcategories }
        : {}),
      budgetName: budget.name,
      currencyCode: budget.currencyCode,
      strategy: budget.strategy,
      period: { start: periodStart, end: periodEnd },
      totalBudgeted: summary.totalBudgeted,
      totalSpent: summary.totalSpent,
      knownTotalSpent: summary.knownTotalSpent,
      valuationComplete: summary.valuationComplete,
      budgetedComplete: summary.budgetedComplete,
      budgetedMissingRatePairs: summary.budgetedMissingRatePairs,
      missingRatePairs: summary.missingRatePairs,
      totalIncome: summary.totalIncome,
      categoryIncome: summary.categoryIncome,
      transferFunding: summary.transferFunding,
      remaining: summary.remaining,
      percentUsed: summary.percentUsed,
      overBudgetCategories,
      nearLimitCategories,
      incompleteCategories,
      categoryCount: summary.categoryBreakdown.filter((c) => !c.isIncome)
        .length,
    };

    if (velocity) {
      result.velocity = {
        dailyBurnRate: velocity.dailyBurnRate,
        safeDailySpend: velocity.safeDailySpend,
        upcomingBillsComplete: velocity.upcomingBillsComplete,
        spendingComplete: velocity.spendingComplete,
        spendingMissingRatePairs: velocity.spendingMissingRatePairs,
        budgetedComplete: velocity.budgetedComplete,
        budgetedMissingRatePairs: velocity.budgetedMissingRatePairs,
        projectedTotal: velocity.projectedTotal,
        projectedVariance: velocity.projectedVariance,
        daysRemaining: velocity.daysRemaining,
        paceStatus: velocity.paceStatus,
        projectionMissingRatePairs: velocity.projectionMissingRatePairs,
      };
    }

    if (healthScore) {
      result.healthScore = {
        score: healthScore.score,
        label: healthScore.label,
        ...(healthScore.valuationComplete
          ? {}
          : { missingRatePairs: healthScore.missingRatePairs }),
      };
    }

    if (bucketStatus && bucketStatus.buckets.length > 0) {
      result.buckets = bucketStatus.buckets.map((b) => ({
        name: b.name,
        targetType: b.targetType,
        targetValue: b.targetValue,
        allocated: b.allocated,
        carriedIn: b.carriedIn,
        spent: b.spent,
        available: b.available,
        percentUsed: b.percentUsed,
      }));
      result.bucketIncome = bucketStatus.income;
      result.unallocated = bucketStatus.unallocated;
    }

    return result;
  }

  private resolvePeriodDates(period: string): {
    periodStart: string;
    periodEnd: string;
  } {
    if (period === "PREVIOUS") {
      return getPreviousMonthPeriodDates();
    }

    const parsed = parsePeriodFromYYYYMM(period);
    if (parsed) {
      return parsed;
    }

    return getCurrentMonthPeriodDates();
  }
}
