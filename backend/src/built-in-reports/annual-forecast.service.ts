import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { todayYMD } from "../common/date-utils";
import { FxAggregate } from "../common/fx-aggregate";
import { sumMoney } from "../common/round.util";
import {
  type CategoryType,
  categoryTypeOfOrUndefined,
} from "../categories/category-type.util";
import { Category } from "../categories/entities/category.entity";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { InvestmentTransactionsService } from "../securities/investment-transactions.service";
import { BudgetsService } from "../budgets/budgets.service";
import {
  OUTSIDE_TRANSFER_INCOME_KEY,
  annualLineMonthPlan,
} from "../budgets/budget-annual-report.service";
import {
  AnnualCategoryNode,
  AnnualFigure,
  AnnualLineInput,
  AnnualRowKind,
  buildAnnualSection,
  figureOf,
  negateFigure,
  sectionMonthlyFigures,
  sumFigures,
} from "../budgets/budget-annual-report.util";
import { readCategoryOwners } from "../budgets/budget-category-rollup.util";
import {
  floatClaimedCategoryIds,
  lineSpendingKey,
} from "../budgets/budget-float-spending.util";
import { linePlanForMonth } from "../budgets/budget-month-plan.util";
import {
  CategorySpending,
  budgetTransfersInAsIncome,
  exactAggregate,
  queryCategorySpendingBuckets,
  resolveBudgetLineBudgeted,
  resolveCategoryMissingPairs,
  resolveCategorySpentAggregate,
  resolveCategorySpentOrNull,
  resolveOutsideTransferIncomeAggregate,
} from "../budgets/budget-spending.util";
import { Budget } from "../budgets/entities/budget.entity";
import { BudgetCategory } from "../budgets/entities/budget-category.entity";
import type { AnnualForecastResponse, ForecastRealized } from "./dto";
import {
  ForecastLineInfo,
  forecastLine,
  forecastSection,
  lastActualIndex,
} from "./annual-forecast.util";
import {
  ForecastSale,
  forecastSalesOf,
  realizedMonths,
} from "./annual-forecast-realized";
import { realizedGapsOf } from "./income-realized-result";
import { ReportCurrencyService } from "./report-currency.service";

export interface AnnualForecastOptions {
  budgetId: string;
  year: number;
  includeRealizedGains?: boolean;
}

/** The keys of the rows no category names. */
export const UNCATEGORIZED_INCOME_KEY = "uncategorized-income";
export const UNCATEGORIZED_EXPENSE_KEY = "uncategorized-expense";

interface ExtraRow {
  key: string;
  kind: AnnualRowKind;
  name: string;
  months: AnnualFigure[];
}

/** What the ledger holds for the months that are over. */
interface ActualsRead {
  buckets: ReadonlyMap<string, CategorySpending>;
  tree: Map<string, AnnualCategoryNode>;
  /** A line planned at nothing for each category no line of the budget claims. */
  unbudgeted: BudgetCategory[];
  /** The float that counts uncategorized outflows; null when the budget's own does. */
  uncategorized: BudgetCategory | null;
}

/**
 * The Rolling Annual Forecast (docs/specs/rolling-annual-forecast.md, issue
 * #3396): the months that are over as the ledger has them, the rest of the
 * year as the budget plans it, and on request the realized investment gains
 * and losses so far. It writes nothing.
 */
@Injectable()
export class AnnualForecastService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly budgetsService: BudgetsService,
    private readonly investmentTransactions: InvestmentTransactionsService,
    private readonly reportCurrency: ReportCurrencyService,
  ) {}

  async getAnnualForecast(
    userId: string,
    { budgetId, year, includeRealizedGains }: AnnualForecastOptions,
  ): Promise<AnnualForecastResponse> {
    const budget = await this.budgetsService.findOne(userId, budgetId);
    const places = await this.reportCurrency.getReportPlaces(
      budget.currencyCode,
    );
    const today = todayYMD();
    const lastActual = lastActualIndex(year, today);
    const months = Array.from(
      { length: 12 },
      (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`,
    );
    const lines = budget.categories ?? [];
    const read = await this.readActuals(userId, budget, months, lastActual);
    const spendingOf = (month: number): CategorySpending | undefined =>
      month <= lastActual ? read.buckets.get(months[month]) : undefined;

    const lineMonths = (bc: BudgetCategory): AnnualFigure[] =>
      months.map((monthKey, i) => {
        const figure =
          i <= lastActual
            ? actualFigure(budget, lines, bc, monthKey, spendingOf(i))
            : plannedFigure(budget, lines, bc, monthKey);
        return bc.isIncome ? figure : negateFigure(figure);
      });

    const info = new Map<string, ForecastLineInfo>();
    const operating: AnnualLineInput[] = [];
    const transfers: AnnualLineInput[] = [];
    for (const bc of lines) {
      const input = lineInput(bc, lineMonths(bc));
      if (isTransferBudgetLine(bc)) {
        transfers.push(input);
        if (bc.isIncome) info.set(bc.id, { isTransferIn: true });
      } else {
        operating.push(input);
      }
    }
    for (const bc of read.unbudgeted) {
      const figures = lineMonths(bc);
      if (!figures.some(movedMoney)) continue;
      operating.push(lineInput(bc, figures));
      info.set(bc.id, { isUnbudgeted: true });
    }

    const incomeLines = operating.filter((line) => line.isIncome);
    const expenseLines = operating.filter((line) => !line.isIncome);
    const incomeExtra = keepMoved({
      key: UNCATEGORIZED_INCOME_KEY,
      kind: "uncategorized",
      name: "",
      months: months.map((_, i) =>
        aggregateFigure(spendingOf(i)?.floatSkippedInflowAggregate),
      ),
    });
    const { uncategorized } = read;
    const expenseExtra =
      uncategorized === null
        ? []
        : keepMoved({
            key: UNCATEGORIZED_EXPENSE_KEY,
            kind: "uncategorized",
            name: "",
            months: lineMonths(uncategorized),
          });
    for (const extra of [...incomeExtra, ...expenseExtra]) {
      info.set(extra.key, { isUnbudgeted: true });
    }

    const income = forecastSection(
      buildAnnualSection(incomeLines, read.tree, places, null, incomeExtra),
      info,
    );
    const expenses = forecastSection(
      buildAnnualSection(expenseLines, read.tree, places, null, expenseExtra),
      info,
    );
    const operatingMonths = sectionMonthlyFigures(operating, [
      ...incomeExtra,
      ...expenseExtra,
    ]);
    const operatingResult = forecastLine(operatingMonths, places, true);

    const chargeMonths = tradingChargeMonths(
      months.map((_, i) => spendingOf(i)),
      [
        ...lines.filter((bc) => !isTransferBudgetLine(bc)),
        ...read.unbudgeted,
        ...(uncategorized ? [uncategorized] : []),
      ],
    );
    const chargeTotal = sumFigures(chargeMonths);
    const realized = includeRealizedGains
      ? await this.realizedOf(
          userId,
          budget.currencyCode,
          year,
          today,
          places,
          operatingMonths,
          chargeMonths,
        )
      : null;

    const outside = budgetTransfersInAsIncome(budget.config)
      ? [outsideTransferRow(months.map((_, i) => spendingOf(i)))]
      : [];
    for (const row of outside) info.set(row.key, { isTransferIn: true });
    const transferSection =
      transfers.length + outside.length === 0
        ? null
        : forecastSection(
            buildAnnualSection(transfers, read.tree, places, null, outside),
            info,
          );

    // A section's total is unknown while any part of it is, so these two
    // speak for every row.
    const totals = [
      operatingResult.total,
      ...(transferSection ? [transferSection.total] : []),
    ];
    return {
      budgetId: budget.id,
      year,
      currencyCode: budget.currencyCode,
      months,
      actualThrough: lastActual < 0 ? null : months[lastActual],
      income,
      expenses,
      operatingResult,
      realized,
      transfers: transferSection,
      tradingCharges: chargeTotal.complete
        ? chargeTotal.actual.knownSubtotalAt(places)
        : null,
      valuationComplete: totals.every((cell) => cell.value !== null),
      missingRatePairs: [
        ...new Set(totals.flatMap((cell) => cell.missingRatePairs ?? [])),
      ].sort(),
    };
  }

  /**
   * The ledger through the last month that is over, by the budget's own read.
   * A category no line claims is read through a line of its own planned at
   * nothing, and uncategorized rows through a float, so every rule of that
   * read (accounts, splits, postings, conversion) holds for them too; a
   * transfer one of the budget's transfer lines counts stays on that line. On a
   * budget with a float the float already counts the unclaimed spending
   * (INV-BUDGET-005), so only the income categories are added.
   */
  private async readActuals(
    userId: string,
    budget: Budget,
    months: readonly string[],
    lastActual: number,
  ): Promise<ActualsRead> {
    const lines = budget.categories ?? [];
    const hasFloat = lines.some((bc) => bc.isFloat);
    return withScopedDb(this.dataSource, async (m) => {
      const categories = await m.getRepository(Category).find({
        select: { id: true, name: true, parentId: true, categoryType: true },
        where: { userId },
      });
      const tree = new Map<string, AnnualCategoryNode>(
        categories.map((c) => [
          c.id,
          { id: c.id, name: c.name, parentId: c.parentId ?? null },
        ]),
      );
      if (lastActual < 0) {
        return {
          buckets: new Map(),
          tree,
          unbudgeted: [],
          uncategorized: null,
        };
      }

      const lined = lines.flatMap((bc) => bc.categoryId ?? []);
      const owners = await readCategoryOwners(
        m,
        userId,
        lined,
        lines.flatMap((bc) =>
          bc.includeSubcategories && bc.categoryId ? [bc.categoryId] : [],
        ),
      );
      const claimed = new Set(floatClaimedCategoryIds(lined, owners));
      const added: ReadonlySet<CategoryType> = new Set(
        hasFloat ? ["income"] : ["income", "expense"],
      );
      const unbudgeted = categories
        .filter((c) => !claimed.has(c.id) && added.has(c.categoryType))
        .map((c) =>
          unplannedLine(budget.id, {
            id: `unbudgeted:${c.id}`,
            categoryId: c.id,
            category: c,
            isIncome: c.categoryType === "income",
          }),
        );
      const uncategorized = hasFloat
        ? null
        : unplannedLine(budget.id, {
            id: UNCATEGORIZED_EXPENSE_KEY,
            isFloat: true,
          });
      const { buckets } = await queryCategorySpendingBuckets(
        m.getRepository(Transaction),
        m.getRepository(TransactionSplit),
        userId,
        [...lines, ...unbudgeted, ...(uncategorized ? [uncategorized] : [])],
        `${months[0]}-01`,
        lastDayOf(months[lastActual]),
        (txDate) => txDate.slice(0, 7),
        budget.id,
        undefined,
        new Set(unbudgeted.map((bc) => bc.categoryId as string)),
      );
      return { buckets, tree, unbudgeted, uncategorized };
    });
  }

  /**
   * The realized lines and the result they end in: the sales of the year up
   * to `today`, whichever account they were in, with the categorized charges
   * the expenses already hold added back once (INV-CHARGE-006).
   */
  private async realizedOf(
    userId: string,
    currency: string,
    year: number,
    today: string,
    places: number,
    operatingMonths: readonly AnnualFigure[],
    chargeMonths: readonly AnnualFigure[],
  ): Promise<ForecastRealized> {
    const yearEnd = `${year}-12-31`;
    const endDate = today < yearEnd ? today : yearEnd;
    const started = endDate >= `${year}-01-01`;
    const sales: ForecastSale[] = started
      ? await forecastSalesOf(
          await this.investmentTransactions.getRealizedGains(userId, {
            startDate: `${year}-01-01`,
            endDate,
          }),
          currency,
          this.reportCurrency,
        )
      : [];
    const { gains, losses } = realizedMonths(sales);
    const charged = chargeMonths.some(movedMoney);
    return {
      gains: forecastLine(gains, places, false),
      losses: forecastLine(losses, places, false),
      tradingCharges: charged
        ? forecastLine([...chargeMonths], places, false)
        : null,
      totalResult: forecastLine(
        operatingMonths.map((figure, i) =>
          sumFigures([figure, gains[i], losses[i], chargeMonths[i]]),
        ),
        places,
        false,
      ),
      through: started ? endDate.slice(0, 7) : null,
      ...realizedGapsOf(sales),
    };
  }
}

/** The last day of a `YYYY-MM` month. */
function lastDayOf(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${monthKey}-${String(days).padStart(2, "0")}`;
}

/** A transfer line, or a line on a Transfer category: money moving, no result. */
function isTransferBudgetLine(bc: BudgetCategory): boolean {
  return bc.isTransfer || categoryTypeOfOrUndefined(bc.category) === "transfer";
}

/** A line the budget does not have, planned at nothing, for the actuals read. */
function unplannedLine(
  budgetId: string,
  over: Partial<BudgetCategory>,
): BudgetCategory {
  return Object.assign(new BudgetCategory(), {
    budgetId,
    categoryId: null,
    category: null,
    amount: 0,
    isIncome: false,
    isTransfer: false,
    isFloat: false,
    transferAccountId: null,
    includeSubcategories: false,
    monthAmounts: [],
    ...over,
  });
}

function lineInput(
  bc: BudgetCategory,
  months: AnnualFigure[],
): AnnualLineInput {
  return {
    budgetCategoryId: bc.id,
    categoryId: bc.categoryId,
    name: bc.isTransfer
      ? (bc.transferAccount?.name ?? "")
      : (bc.category?.name ?? ""),
    isIncome: bc.isIncome,
    isFloat: bc.isFloat === true,
    isTransfer: bc.isTransfer,
    transferAccountId: bc.transferAccountId,
    includeSubcategories: bc.includeSubcategories === true,
    months,
  };
}

/** A month that is over: what the ledger holds, beside the plan it had. */
function actualFigure(
  budget: Budget,
  lines: readonly BudgetCategory[],
  bc: BudgetCategory,
  monthKey: string,
  spending: CategorySpending | undefined,
): AnnualFigure {
  const plan = annualLineMonthPlan(budget, lines, bc, monthKey, spending);
  if (!spending) {
    return figureOf(plan.budgeted, new FxAggregate(), null, plan.missingPairs);
  }
  return figureOf(
    plan.budgeted,
    resolveCategorySpentAggregate(bc, spending),
    resolveCategorySpentOrNull(bc, spending) === null
      ? resolveCategoryMissingPairs(bc, spending)
      : null,
    plan.missingPairs,
  );
}

/**
 * The current month or a later one: the plan stands for both sides. An
 * income-linked expense line plans its percentage of the income planned for
 * the month, whose actual income has not happened yet.
 */
function plannedFigure(
  budget: Budget,
  lines: readonly BudgetCategory[],
  bc: BudgetCategory,
  monthKey: string,
): AnnualFigure {
  const plannedIncome =
    budget.incomeLinked && !bc.isIncome
      ? sumMoney(
          lines
            .filter((line) => line.isIncome)
            .map((line) => linePlanForMonth(budget, line, monthKey)),
        )
      : 0;
  const plan = resolveBudgetLineBudgeted(
    bc,
    budget,
    plannedIncome,
    `${monthKey}-01`,
  );
  return figureOf(plan, exactAggregate(plan), null);
}

/** An aggregate nothing plans, as a figure; an absent one is a known zero. */
function aggregateFigure(aggregate: FxAggregate | undefined): AnnualFigure {
  const actual = aggregate ?? new FxAggregate();
  return figureOf(0, actual, actual.isComplete ? null : actual.missingPairs);
}

/** Whether a figure holds money or something unknown, read before rounding. */
function movedMoney(figure: AnnualFigure): boolean {
  return !figure.complete || figure.actual.sign !== 0;
}

function keepMoved(row: ExtraRow): ExtraRow[] {
  return row.months.some(movedMoney) ? [row] : [];
}

/** `config.transfersInAsIncome`: transfers in no line names, planned at nothing. */
function outsideTransferRow(
  spendings: readonly (CategorySpending | undefined)[],
): ExtraRow {
  return {
    key: OUTSIDE_TRANSFER_INCOME_KEY,
    kind: "outsideTransferIncome",
    name: "",
    months: spendings.map((spending) =>
      spending
        ? figureOf(
            0,
            resolveOutsideTransferIncomeAggregate(spending),
            spending.outsideTransferIncomeComplete
              ? null
              : spending.outsideMissingPairs,
          )
        : aggregateFigure(undefined),
    ),
  };
}

/** Per month, the trading charges inside the figures of `counted`, each key once. */
function tradingChargeMonths(
  spendings: readonly (CategorySpending | undefined)[],
  counted: readonly BudgetCategory[],
): AnnualFigure[] {
  const keys = new Set(counted.flatMap((bc) => lineSpendingKey(bc) ?? []));
  return spendings.map((spending) =>
    aggregateFigure(
      FxAggregate.sum(
        [...keys].flatMap(
          (key) => spending?.tradingChargesAggregates?.get(key) ?? [],
        ),
      ),
    ),
  );
}
