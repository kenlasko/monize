import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { assetValueChangeExclusionSql } from "../common/asset-value-change-filter.util";
import { categoryTypeOfOrUndefined } from "../categories/category-type.util";
import { Injectable, Logger } from "@nestjs/common";
import { Between, DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { CategoryGroup } from "./entities/budget-category.entity";
import { resolveLineGroups } from "./effective-budget-group.util";
import { BudgetPeriod, PeriodStatus } from "./entities/budget-period.entity";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import {
  BudgetsService,
  lineFiguresKnown,
  lineUnknownPairs,
} from "./budgets.service";
import { formatMonthKey } from "../common/date-utils";
import {
  HealthScoreResult,
  HealthScoreHistoryPoint,
  SavingsRatePoint,
} from "./budget-reports.service";
import { MONEY_SCALE, roundToDecimals, sumMoney } from "../common/round.util";
import { reportPlacesOf } from "../common/report-figure";
import {
  budgetExcludedAccountIds,
  CategorySpending,
  excludeBudgetAccounts,
  queryCategorySpending,
  queryCategorySpendingBuckets,
  sumLineActuals,
  categoryExpenseActual,
  resolveOutsideTransferIncomeAggregate,
  isTransferIncomeLine,
  budgetTransfersInAsIncome,
} from "./budget-spending.util";
import { FLOAT_SPENDING_KEY } from "./budget-float-spending.util";
import { FxAggregate } from "../common/fx-aggregate";
import { investmentLinkedSplitExclusion } from "../common/investment-filter.util";
import {
  joinSplitsForAnalytics,
  SPLIT_AMOUNT,
} from "../common/transaction-split-query.util";
import {
  convertRatePartAggregates,
  RatePartRow,
  splitByRateBasis,
} from "../built-in-reports/rate-basis-parts";
import { Budget } from "./entities/budget.entity";
import {
  BudgetTrendReportsService,
  trendActualAggregate,
} from "./budget-trend-reports.service";
import {
  BudgetReportMonthsQuery,
  BudgetReportWindow,
  isCurrentMonthWindow,
  namesReportWindow,
  resolveBudgetReportWindow,
  trailingWindow,
  windowEndYMD,
  windowMonthKeys,
  windowStartYMD,
} from "./budget-report-window";

/** A budget line as the score looks its group up. */
type BudgetLineRef = NonNullable<Budget["categories"]>[number];

/** One expense line as the health score reads it. */
interface ScoredLine {
  categoryId: string;
  categoryName: string;
  budgeted: number;
  percentUsed: number;
  /** The line's own group, as stored. */
  group: CategoryGroup | null;
  /** The group it is scored by: its own, else its category's mark's. */
  effectiveGroup: CategoryGroup | null;
  isFloat?: boolean;
}

/**
 * The score's deductions and bonuses over `lines`: the one rule both the
 * current period and a window are scored by. A line with no budget is left
 * out; a NEED line over budget weighs 1.5 and adds the essential penalty.
 */
function scoreLines(lines: readonly ScoredLine[]): {
  overBudgetDeductions: number;
  underBudgetBonus: number;
  essentialWeightPenalty: number;
  categoryScores: HealthScoreResult["categoryScores"];
} {
  let overBudgetDeductions = 0;
  let underBudgetBonus = 0;
  let essentialWeightPenalty = 0;
  const categoryScores: HealthScoreResult["categoryScores"] = [];

  for (const line of lines) {
    if (line.budgeted <= 0) continue;

    const isEssential = line.effectiveGroup === CategoryGroup.NEED;
    const weight = isEssential ? 1.5 : 1.0;

    let impact = 0;

    if (line.percentUsed > 100) {
      // Over budget: deduct proportionally
      const overagePercent = line.percentUsed - 100;
      const deduction = Math.min(overagePercent * 0.3 * weight, 15);
      overBudgetDeductions += deduction;
      impact = -deduction;

      if (isEssential) {
        // Extra penalty for essential categories over budget
        const extraPenalty = Math.min(overagePercent * 0.1, 5);
        essentialWeightPenalty += extraPenalty;
      }
    } else if (line.percentUsed <= 80) {
      // Under budget: small bonus
      const bonus = Math.min((100 - line.percentUsed) * 0.05, 3);
      underBudgetBonus += bonus;
      impact = bonus;
    }

    categoryScores.push({
      categoryId: line.categoryId,
      categoryName: line.categoryName,
      percentUsed: line.percentUsed,
      impact: roundToDecimals(impact, 2),
      categoryGroup: line.group,
      effectiveCategoryGroup: line.effectiveGroup,
      ...(line.isFloat ? { isFloat: true as const } : {}),
    });
  }

  return {
    overBudgetDeductions,
    underBudgetBonus,
    essentialWeightPenalty,
    categoryScores,
  };
}

/** A transaction's calendar month, `YYYY-MM`. */
const MONTH_SQL = "TO_CHAR(DATE_TRUNC('month', t.transaction_date), 'YYYY-MM')";

/** What an income row is split by so each part converts at its own rate. */
const INCOME_RATE_BASIS = {
  currency: "t.currency_code",
  date: "t.transaction_date",
  originalCurrency: "t.original_currency_code",
  exchangeRate: "t.exchange_rate",
};

@Injectable()
export class BudgetHealthReportsService {
  private readonly logger = new Logger(BudgetHealthReportsService.name);

  constructor(
    private dataSource: DataSource,
    private budgetsService: BudgetsService,
    private trendReports: BudgetTrendReportsService,
    private exchangeRates: ExchangeRateService,
  ) {}

  /**
   * The budget's health, 0-100. Without a window (or with one that is just
   * the current month) it scores the current period from the budget page's
   * own summary. Over any other window it scores the window as ONE period:
   * each line's budget and actual summed across the window's months, never an
   * average of monthly scores.
   */
  async getHealthScore(
    userId: string,
    budgetId: string,
    query?: BudgetReportMonthsQuery,
  ): Promise<HealthScoreResult> {
    const budget = await this.budgetsService.findOne(userId, budgetId);

    if (namesReportWindow(query)) {
      const window = await resolveBudgetReportWindow(
        this.dataSource,
        budget,
        query,
      );
      if (!isCurrentMonthWindow(window)) {
        return this.getWindowHealthScore(userId, budget, window);
      }
    }

    const summary = await this.budgetsService.getSummary(userId, budgetId);
    const expenseCategories = summary.categoryBreakdown.filter(
      (c) => !c.isIncome,
    );

    // Build a budget category lookup for categoryGroup
    const bcMap = new Map<string, BudgetLineRef>();
    for (const bc of budget.categories || []) {
      bcMap.set(bc.id, bc);
    }
    const groups = await this.effectiveLineGroups(userId, budget);

    const baseScore = 100;
    // A score over partial spending would read as a measurement: a row with no
    // rate to the budget currency makes it unknown (audit #2365 p).
    const unknownLines = expenseCategories.filter((c) => !lineFiguresKnown(c));
    if (unknownLines.length > 0) {
      return {
        score: null,
        label: null,
        valuationComplete: false,
        // Each unknown line's own pairs, spent and budgeted.
        missingRatePairs: [
          ...new Set(unknownLines.flatMap((c) => lineUnknownPairs(c))),
        ].sort(),
        breakdown: {
          baseScore,
          overBudgetDeductions: 0,
          underBudgetBonus: 0,
          trendBonus: 0,
          essentialWeightPenalty: 0,
        },
        categoryScores: [],
      };
    }
    const {
      overBudgetDeductions,
      underBudgetBonus,
      essentialWeightPenalty,
      categoryScores,
    } = scoreLines(
      expenseCategories.map((cat) => ({
        categoryId: cat.categoryId || "",
        categoryName: cat.categoryName,
        budgeted: cat.budgeted,
        percentUsed: cat.percentUsed,
        group: bcMap.get(cat.budgetCategoryId)?.categoryGroup || null,
        effectiveGroup: groups.get(cat.budgetCategoryId) ?? null,
        isFloat: cat.isFloat,
      })),
    );

    // Trend bonus: compare current vs previous period
    const trendBonus = await this.computeTrendBonus(userId, budget);

    return this.assembleScore(
      { overBudgetDeductions, underBudgetBonus, essentialWeightPenalty },
      trendBonus,
      categoryScores,
    );
  }

  /**
   * A window scored as one period: per expense line, the window's budget and
   * actual summed unrounded across its months (rule 2 of
   * `docs/specs/report-rounding-and-aggregation.md`), the percentage of the two
   * sums scored by the current period's rule. Budget 100 a month for three
   * months against 120 + 90 + 150 is 360 of 300, 120% used, not the mean of
   * three months' scores. The trend bonus compares the window's last two
   * closed periods.
   */
  private async getWindowHealthScore(
    userId: string,
    budget: Budget,
    window: BudgetReportWindow,
  ): Promise<HealthScoreResult> {
    const baseScore = 100;
    const figures = await this.trendReports.getCategoryTrendFigures(
      userId,
      budget,
      windowMonthKeys(window).length,
      undefined,
      window,
    );

    // A month with a row that had no rate leaves its line's sum unknown, and
    // a score over partial spending would read as a measurement.
    const unknownPoints = figures.flatMap((series) =>
      series.data.filter((point) => point.valuationComplete === false),
    );
    if (unknownPoints.length > 0) {
      return {
        score: null,
        label: null,
        valuationComplete: false,
        missingRatePairs: [
          ...new Set(unknownPoints.flatMap((p) => p.missingRatePairs ?? [])),
        ].sort(),
        breakdown: {
          baseScore,
          overBudgetDeductions: 0,
          underBudgetBonus: 0,
          trendBonus: 0,
          essentialWeightPenalty: 0,
        },
        categoryScores: [],
      };
    }

    const bcMap = new Map<string, BudgetLineRef>();
    for (const bc of budget.categories || []) {
      bcMap.set(bc.id, bc);
    }
    const groups = await this.effectiveLineGroups(userId, budget);

    const lines: ScoredLine[] = figures.map((series) => {
      const budgeted = sumMoney(
        series.data.map((p) => p.budgeted),
        MONEY_SCALE,
      );
      // The months' exact actuals folded, not their readings (INV-REPORT-005).
      const actual = FxAggregate.sum(
        series.data.map(trendActualAggregate),
      ).unroundedSubtotal;
      const line = series.budgetCategoryId
        ? bcMap.get(series.budgetCategoryId)
        : undefined;
      return {
        categoryId: series.categoryId,
        categoryName: series.categoryName,
        budgeted,
        percentUsed:
          budgeted > 0 ? roundToDecimals((actual / budgeted) * 100, 2) : 0,
        group: line?.categoryGroup || null,
        effectiveGroup: line ? (groups.get(line.id) ?? null) : null,
      };
    });

    // A window with nothing budgeted in it (months before the budget began)
    // has nothing to score: the base of 100 with no deductions would read as
    // an "Excellent" month that was never budgeted.
    if (!lines.some((line) => line.budgeted > 0)) {
      return {
        score: null,
        label: null,
        valuationComplete: true,
        missingRatePairs: [],
        budgetedInPeriod: false,
        breakdown: {
          baseScore,
          overBudgetDeductions: 0,
          underBudgetBonus: 0,
          trendBonus: 0,
          essentialWeightPenalty: 0,
        },
        categoryScores: [],
      };
    }

    const scored = scoreLines(lines);
    const trendBonus = await this.computeTrendBonus(userId, budget, window);
    return this.assembleScore(scored, trendBonus, scored.categoryScores);
  }

  private assembleScore(
    parts: {
      overBudgetDeductions: number;
      underBudgetBonus: number;
      essentialWeightPenalty: number;
    },
    trendBonus: number,
    categoryScores: HealthScoreResult["categoryScores"],
  ): HealthScoreResult {
    const baseScore = 100;
    const { overBudgetDeductions, underBudgetBonus, essentialWeightPenalty } =
      parts;
    const rawScore =
      baseScore -
      overBudgetDeductions -
      essentialWeightPenalty +
      underBudgetBonus +
      trendBonus;

    const score = Math.min(100, Math.max(0, Math.round(rawScore)));
    const label = this.getScoreLabel(score);

    return {
      score,
      label,
      valuationComplete: true,
      missingRatePairs: [],
      breakdown: {
        baseScore,
        overBudgetDeductions: roundToDecimals(overBudgetDeductions, 2),
        underBudgetBonus: roundToDecimals(underBudgetBonus, 2),
        trendBonus: roundToDecimals(trendBonus, 2),
        essentialWeightPenalty: roundToDecimals(essentialWeightPenalty, 2),
      },
      categoryScores,
    };
  }

  async getHealthScoreHistory(
    userId: string,
    budgetId: string,
    months: number,
    query?: BudgetReportMonthsQuery,
  ): Promise<HealthScoreHistoryPoint[]> {
    const budget = await this.budgetsService.findOne(userId, budgetId);
    const window = namesReportWindow(query)
      ? await resolveBudgetReportWindow(this.dataSource, budget, query)
      : null;

    // A window reads every period starting in it; the `months` form keeps
    // its original read of the first `months` periods.
    const periods = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(BudgetPeriod).find({
        where: window
          ? {
              budgetId: budget.id,
              periodStart: Between(
                windowStartYMD(window),
                windowEndYMD(window),
              ),
            }
          : { budgetId: budget.id },
        order: { periodStart: "ASC" },
        ...(window ? {} : { take: months }),
        relations: ["periodCategories", "periodCategories.budgetCategory"],
      }),
    );

    if (periods.length === 0) {
      return [];
    }

    // Build a budget category lookup for categoryGroup
    const bcMap = new Map<string, BudgetLineRef>();
    for (const bc of budget.categories || []) {
      bcMap.set(bc.id, bc);
    }
    const groups = await this.effectiveLineGroups(userId, budget);

    const result: HealthScoreHistoryPoint[] = [];

    for (const period of periods) {
      const cats = (period.periodCategories || []).filter(
        (pc) => !pc.budgetCategory?.isIncome,
      );

      let overBudgetDeductions = 0;
      let underBudgetBonus = 0;
      let essentialWeightPenalty = 0;

      // An open period has no frozen actuals: read the budget page's own,
      // converted into the budget's currency, once for the period.
      const openSpending =
        period.status === PeriodStatus.OPEN
          ? await this.periodSpending(userId, budget, period)
          : null;

      for (const pc of cats) {
        const budgeted = Number(pc.budgetedAmount) || 0;
        if (budgeted <= 0) continue;

        let actual = Number(pc.actualAmount) || 0;
        const spendingKey = pc.budgetCategory?.isFloat
          ? FLOAT_SPENDING_KEY
          : pc.categoryId;
        if (openSpending && spendingKey) {
          // A category with a row that had no rate has no known actual: it is
          // left out of the score rather than scored on its converted part.
          if (openSpending.incompleteCategoryIds.has(spendingKey)) continue;
          actual = categoryExpenseActual(openSpending.spendingMap, spendingKey);
        }

        const percentUsed = (actual / budgeted) * 100;

        const bc = pc.budgetCategory
          ? bcMap.get(pc.budgetCategory.id)
          : undefined;
        const isEssential =
          (bc ? groups.get(bc.id) : null) === CategoryGroup.NEED;
        const weight = isEssential ? 1.5 : 1.0;

        if (percentUsed > 100) {
          const overagePercent = percentUsed - 100;
          const deduction = Math.min(overagePercent * 0.3 * weight, 15);
          overBudgetDeductions += deduction;
          if (isEssential) {
            essentialWeightPenalty += Math.min(overagePercent * 0.1, 5);
          }
        } else if (percentUsed <= 80) {
          const bonus = Math.min((100 - percentUsed) * 0.05, 3);
          underBudgetBonus += bonus;
        }
      }

      const rawScore =
        100 - overBudgetDeductions - essentialWeightPenalty + underBudgetBonus;
      const score = Math.min(100, Math.max(0, Math.round(rawScore)));

      result.push({
        monthKey: this.formatPeriodMonthKey(period.periodStart),
        score,
        label: this.getScoreLabel(score),
      });
    }

    return result;
  }

  async getSavingsRate(
    userId: string,
    budgetId: string,
    months: number,
    query?: BudgetReportMonthsQuery,
  ): Promise<SavingsRatePoint[]> {
    const budget = await this.budgetsService.findOne(userId, budgetId);
    // The window `query` names, or the `months` ending with the current one.
    const window = namesReportWindow(query)
      ? await resolveBudgetReportWindow(this.dataSource, budget, query)
      : trailingWindow(months);
    const rangeStart = windowStartYMD(window);
    const rangeEnd = windowEndYMD(window);
    // Each figure leaves rounded once at the budget currency's places
    // (docs/specs/report-rounding-and-aggregation.md section 6).
    const places = await reportPlacesOf(this.dataSource, budget.currencyCode);

    const incomeCategories = (budget.categories || []).filter(
      (bc) => bc.isIncome,
    );
    const expenseCategories = (budget.categories || []).filter(
      (bc) => !bc.isIncome,
    );

    // A transfer income line is an income line too (issue #2141), so a budget
    // whose only income line is one reads its income from its lines, not the
    // all-deposits fallback below, as its summary does (spec section 5).
    const incomeLines = incomeCategories.filter(
      (bc) => bc.categoryId !== null || isTransferIncomeLine(bc),
    );
    // An outgoing line on a Transfer category moves money out of the budget
    // as a per-account outgoing transfer line does, so it is no spending
    // here either (docs/specs/transfer-categories.md section 6.1).
    const spendingLines = [
      ...incomeLines,
      ...expenseCategories.filter(
        (bc) =>
          bc.isFloat ||
          (bc.categoryId !== null &&
            !bc.isTransfer &&
            categoryTypeOfOrUndefined(bc.category) !== "transfer"),
      ),
    ];

    const excludedAccountIds = budgetExcludedAccountIds(budget.config);

    // No income categories: the income side is every positive non-transfer
    // transaction of the window outside the asset valuation categories, converted into the budget's currency at each
    // row's own rate or the market rate on its date (issue #2155). A month
    // with a foreign row that has no rate is reported incomplete and keeps
    // only its budget-currency income (`convertRatePartAggregates` withholds
    // the month's whole foreign figure); nothing is added 1:1. Each month is
    // one aggregate over its native rows and its converted foreign parts, read
    // once (`docs/specs/report-rounding-and-aggregation.md` rule 2).
    const incomeByMonth = new Map<string, FxAggregate>();
    const foreignIncomeMonths = new Set<string>();
    if (incomeLines.length === 0) {
      const rows: RatePartRow[] = await withScopedDb(
        this.dataSource,
        async (m) => {
          // Line grain: a split reads its lines, not its net, and its
          // transfer lines are left out (spec split-line-equivalence rules
          // 1, 4 and 5).
          const qb = excludeBudgetAccounts(
            m
              .getRepository(Transaction)
              .createQueryBuilder("t")
              .select(MONTH_SQL, "month")
              .addSelect("t.currency_code", "currencyCode")
              .addSelect(`COALESCE(SUM(${SPLIT_AMOUNT}), 0)`, "total")
              .where("t.user_id = :userId", { userId })
              .andWhere(`${SPLIT_AMOUNT} > 0`)
              .andWhere("t.is_transfer = false")
              .andWhere("t.transaction_date >= :start", { start: rangeStart })
              .andWhere("t.transaction_date <= :end", { end: rangeEnd })
              .andWhere("t.status != :void", { void: "VOID" }),
            excludedAccountIds,
          );
          // An embedded investment line is the trade's cash side, not income.
          joinSplitsForAnalytics(qb)
            .andWhere(investmentLinkedSplitExclusion("ts"))
            .andWhere(assetValueChangeExclusionSql("t", "ts"))
            .groupBy(MONTH_SQL)
            .addGroupBy("t.currency_code");
          splitByRateBasis(qb, INCOME_RATE_BASIS, budget.currencyCode);
          return qb.getRawMany();
        },
      );
      // Outside the read's transaction: a missing day's rate is fetched from
      // the provider first, and no provider call runs with one held open.
      const converted = await convertRatePartAggregates(
        (sql, params) =>
          withScopedDb(this.dataSource, (m) => m.query(sql, params)),
        rows,
        budget.currencyCode,
        (row) => row.month,
        { sums: ["total"], currency: "currencyCode" },
        this.logger,
        { filler: this.exchangeRates, logger: this.logger },
      );
      const monthIncome = (month: string): FxAggregate => {
        let agg = incomeByMonth.get(month);
        if (!agg) {
          agg = new FxAggregate();
          incomeByMonth.set(month, agg);
        }
        return agg;
      };
      for (const row of rows) {
        if (row.currencyCode !== budget.currencyCode) continue;
        monthIncome(row.month).addConverted(parseFloat(row.total || "0"));
      }
      for (const [month, figures] of converted) {
        if (figures.total === null) {
          foreignIncomeMonths.add(month);
          continue;
        }
        monthIncome(month).merge(figures.total);
      }
    }

    // The budget page's own actuals in one query over the window, bucketed by
    // month: net within the category, converted into the budget's currency, the
    // budget's excluded accounts left out.
    // With no line on either side the read still runs for the transfers in
    // `config.transfersInAsIncome` counts, on the budget's other lines (it
    // needs one to name the budget); `sumSide` reads `spendingLines` only.
    const queryLines =
      spendingLines.length > 0 || !budgetTransfersInAsIncome(budget.config)
        ? spendingLines
        : budget.categories || [];
    const spendingByMonth =
      queryLines.length > 0
        ? (
            await withScopedDb(this.dataSource, (m) =>
              queryCategorySpendingBuckets(
                m.getRepository(Transaction),
                m.getRepository(TransactionSplit),
                userId,
                queryLines,
                rangeStart,
                rangeEnd,
                (txDate) => txDate.slice(0, 7),
              ),
            )
          ).buckets
        : null;

    const result: SavingsRatePoint[] = [];

    for (const monthKey of windowMonthKeys(window)) {
      const spending = spendingByMonth?.get(monthKey) ?? null;
      // Each side folds its lines' aggregates and is read once, never the
      // sum of each line's four-place reading (INV-REPORT-005, rule 2).
      const sumSide = (isIncome: boolean): FxAggregate =>
        spending
          ? sumLineActuals(
              spendingLines.filter((bc) => bc.isIncome === isIncome),
              spending,
            )
          : new FxAggregate();

      // `config.transfersInAsIncome` adds to either side's income, folded
      // from its aggregate rather than its four-place reading (rule 2).
      const income = new FxAggregate();
      if (incomeLines.length > 0) {
        income.merge(sumSide(true));
      } else {
        const native = incomeByMonth.get(monthKey);
        if (native) income.merge(native);
      }
      if (spending) {
        income.merge(resolveOutsideTransferIncomeAggregate(spending));
      }
      const expenses = sumSide(false);
      const savings = FxAggregate.difference(income, expenses);
      // A ratio of the unrounded figures, rounded once (rule 8), over an
      // income that reads as money: dust that shows as 0 has no rate.
      const valuationComplete =
        !foreignIncomeMonths.has(monthKey) &&
        (spending?.incompleteCategoryIds.size ?? 0) === 0 &&
        (spending?.incompleteTransferIncomeAccountIds.size ?? 0) === 0 &&
        spending?.outsideTransferIncomeComplete !== false;
      // A ratio has no subtotal form: over the known parts it reads as the
      // real rate, so an incomplete month carries `null` (#2365).
      const savingsRate = !valuationComplete
        ? null
        : income.knownSubtotalAt(places) > 0
          ? roundToDecimals(
              (savings.unroundedSubtotal / income.unroundedSubtotal) * 100,
              2,
            )
          : 0;

      result.push({
        monthKey,
        income: income.knownSubtotalAt(places),
        expenses: expenses.knownSubtotalAt(places),
        savings: savings.knownSubtotalAt(places),
        savingsRate,
        valuationComplete,
      });
    }

    return result;
  }

  // --- Private helpers ---

  private async computeTrendBonus(
    userId: string,
    budget: { id: string },
    window?: BudgetReportWindow,
  ): Promise<number> {
    // The last 2 closed periods for trend comparison: the budget's, or the
    // last two the window holds.
    const recentPeriods = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(BudgetPeriod).find({
        where: {
          budgetId: budget.id,
          status: PeriodStatus.CLOSED,
          ...(window
            ? {
                periodStart: Between(
                  windowStartYMD(window),
                  windowEndYMD(window),
                ),
              }
            : {}),
        },
        order: { periodStart: "DESC" },
        take: 2,
      }),
    );

    if (recentPeriods.length < 2) return 0;

    const [latest, previous] = recentPeriods;
    const latestBudgeted = Number(latest.totalBudgeted) || 1;
    const previousBudgeted = Number(previous.totalBudgeted) || 1;

    const latestPercent =
      (Number(latest.actualExpenses) / latestBudgeted) * 100;
    const previousPercent =
      (Number(previous.actualExpenses) / previousBudgeted) * 100;

    // Improving = spending less of budget than previous month
    if (latestPercent < previousPercent) {
      return Math.min((previousPercent - latestPercent) * 0.2, 5);
    }

    return 0;
  }

  /**
   * The expense actuals of one period through `queryCategorySpending`: net
   * within each category, converted into the budget's currency at each row's
   * own rate or date, the budget's excluded accounts left out. Before issue
   * #2155 an open period summed raw amounts across currencies.
   */
  private periodSpending(
    userId: string,
    budget: Budget,
    period: BudgetPeriod,
  ): Promise<CategorySpending> {
    const lines = (budget.categories || []).filter(
      (bc) =>
        !bc.isIncome &&
        !bc.isTransfer &&
        (bc.categoryId !== null || bc.isFloat),
    );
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

  /** Each of the budget's lines' effective group (CT-6), in one query at most. */
  private effectiveLineGroups(userId: string, budget: Budget) {
    const lines = budget.categories ?? [];
    return withScopedDb(this.dataSource, (m) =>
      resolveLineGroups(m, userId, lines),
    );
  }

  private getScoreLabel(score: number): string {
    if (score >= 90) return "Excellent";
    if (score >= 70) return "Good";
    if (score >= 50) return "Needs Attention";
    return "Off Track";
  }

  private formatPeriodMonthKey(periodStart: string): string {
    const parts = periodStart.split("-");
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    return formatMonthKey(year, month);
  }
}
