import { Injectable } from "@nestjs/common";
import { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { todayYMD } from "../common/date-utils";
import { reportPlacesOf } from "../common/report-figure";
import { FxAggregate } from "../common/fx-aggregate";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { Category } from "../categories/entities/category.entity";
import { BudgetsService } from "./budgets.service";
import {
  CategorySpending,
  budgetTransfersInAsIncome,
  queryCategorySpendingBuckets,
  resolveCategoryMissingPairs,
  resolveCategorySpentAggregate,
  resolveCategorySpentOrNull,
  resolveOutsideTransferIncomeAggregate,
} from "./budget-spending.util";
import { linePlanForMonth } from "./budget-month-plan.util";
import {
  AnnualCategoryNode,
  AnnualCell,
  AnnualFigure,
  AnnualLineInput,
  AnnualSection,
  buildAnnualSection,
  emptyFigure,
  figureOf,
  netCells,
  sectionMonthlyFigures,
  ytdLastIndex,
} from "./budget-annual-report.util";

/** `GET /budgets/:id/reports/annual` (docs/specs/budget-monthly-plan.md section 6). */
export interface BudgetAnnualReport {
  budgetId: string;
  year: number;
  currencyCode: string;
  /** The twelve months, `YYYY-MM`. */
  months: string[];
  /** The last month the year-to-date figures cover; `null` for a future year. */
  ytdThrough: string | null;
  income: AnnualSection;
  expense: AnnualSection;
  net: { months: AnnualCell[]; total: AnnualCell; ytd: AnnualCell | null };
  /** `false` while any actual is unknown (a row with no rate). */
  valuationComplete: boolean;
  missingRatePairs: string[];
}

/** The key the income no line carries is reported under. */
export const OUTSIDE_TRANSFER_INCOME_KEY = "outside-transfer-income";

@Injectable()
export class BudgetAnnualReportService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly budgetsService: BudgetsService,
  ) {}

  async getAnnualReport(
    userId: string,
    budgetId: string,
    year: number,
  ): Promise<BudgetAnnualReport> {
    const budget = await this.budgetsService.findOne(userId, budgetId);
    const places = await reportPlacesOf(this.dataSource, budget.currencyCode);
    const months = Array.from(
      { length: 12 },
      (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`,
    );
    const lines = budget.categories ?? [];
    const outsideOn = budgetTransfersInAsIncome(budget.config);

    // The budget's own read, bucketed by month: its excluded accounts, split
    // lines, transfer lines, the float and the subcategory roll-up, each row
    // converted into the budget's currency at its own rate or date.
    const { buckets, categories } = await withScopedDb(
      this.dataSource,
      async (m) => {
        const read =
          lines.length > 0 || outsideOn
            ? await queryCategorySpendingBuckets(
                m.getRepository(Transaction),
                m.getRepository(TransactionSplit),
                userId,
                lines,
                `${year}-01-01`,
                `${year}-12-31`,
                (txDate) => txDate.slice(0, 7),
                budget.id,
              )
            : { buckets: new Map<string, CategorySpending>() };
        const categories = await m.getRepository(Category).find({
          select: { id: true, name: true, parentId: true },
          where: { userId },
        });
        return { buckets: read.buckets, categories };
      },
    );

    const tree = new Map<string, AnnualCategoryNode>(
      categories.map((c) => [
        c.id,
        { id: c.id, name: c.name, parentId: c.parentId ?? null },
      ]),
    );

    const inputs: AnnualLineInput[] = lines.map((bc) => ({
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
      months: months.map((monthKey): AnnualFigure => {
        const budgeted = linePlanForMonth(budget, bc, monthKey);
        const spending = buckets.get(monthKey);
        if (!spending) return figureOf(budgeted, new FxAggregate(), null);
        const known = resolveCategorySpentOrNull(bc, spending) !== null;
        return figureOf(
          budgeted,
          resolveCategorySpentAggregate(bc, spending),
          known ? null : resolveCategoryMissingPairs(bc, spending),
        );
      }),
    }));

    const outsideRows = outsideOn
      ? [
          {
            key: OUTSIDE_TRANSFER_INCOME_KEY,
            kind: "outsideTransferIncome" as const,
            name: "",
            months: months.map((monthKey): AnnualFigure => {
              const spending = buckets.get(monthKey);
              if (!spending) return emptyFigure();
              return figureOf(
                0,
                resolveOutsideTransferIncomeAggregate(spending),
                spending.outsideTransferIncomeComplete
                  ? null
                  : spending.outsideMissingPairs,
              );
            }),
          },
        ]
      : [];

    const ytdIndex = ytdLastIndex(year, todayYMD());
    const incomeLines = inputs.filter((l) => l.isIncome);
    const expenseLines = inputs.filter((l) => !l.isIncome);
    const income = buildAnnualSection(
      incomeLines,
      tree,
      places,
      ytdIndex,
      outsideRows,
    );
    const expense = buildAnnualSection(expenseLines, tree, places, ytdIndex);
    const net = netCells(
      sectionMonthlyFigures(incomeLines, outsideRows),
      sectionMonthlyFigures(expenseLines),
      places,
      ytdIndex,
    );

    const missing = new Set<string>([
      ...(income.total.missingRatePairs ?? []),
      ...(expense.total.missingRatePairs ?? []),
    ]);
    return {
      budgetId: budget.id,
      year,
      currencyCode: budget.currencyCode,
      months,
      ytdThrough: ytdIndex === null ? null : months[ytdIndex],
      income,
      expense,
      net,
      valuationComplete:
        income.total.actual !== null && expense.total.actual !== null,
      missingRatePairs: [...missing].sort(),
    };
  }
}
