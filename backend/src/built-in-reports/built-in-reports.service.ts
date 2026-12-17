import { Injectable } from "@nestjs/common";
import {
  SpendingReportsService,
  type SpendingByCategoryOptions,
} from "./spending-reports.service";
import type { YearOverYearWindow } from "./year-over-year-window";
import {
  IncomeReportsService,
  type IncomeVsExpensesOptions,
} from "./income-reports.service";
import { ComparisonReportsService } from "./comparison-reports.service";
import {
  AnomalyReportsService,
  SPENDING_ANOMALY_DEFAULT_MONTHS,
  SPENDING_ANOMALY_DEFAULT_THRESHOLD,
} from "./anomaly-reports.service";
import { TaxRecurringReportsService } from "./tax-recurring-reports.service";
import { isActingForAnotherUser } from "../common/request-context";
import { type LlmTaxSummary, toLlmTaxSummary } from "./tax-summary-llm";
import { DataQualityReportsService } from "./data-quality-reports.service";
import { MonthlyComparisonService } from "./monthly-comparison.service";
import { MonthlyCategoryBreakdownService } from "./monthly-category-breakdown.service";
import type { MonthlyCategoryBreakdownOptions } from "./monthly-category-breakdown-options";
import { CashFlowSankeyService } from "./cash-flow-sankey.service";
import { InvestmentTransactionsService } from "../securities/investment-transactions.service";
import { realizedSaleOf } from "./income-realized-result";
import {
  SpendingByCategoryResponse,
  SpendingByPayeeResponse,
  IncomeBySourceResponse,
  MonthlySpendingTrendResponse,
  IncomeVsExpensesResponse,
  YearOverYearResponse,
  WeekendVsWeekdayResponse,
  SpendingAnomaliesResponse,
  TaxSummaryResponse,
  RecurringExpensesResponse,
  BillPaymentHistoryResponse,
  UncategorizedTransactionsResponse,
  DuplicateTransactionsResponse,
  MonthlyComparisonResponse,
  MonthlyCategoryBreakdownResponse,
  CashFlowSankeyResponse,
  SankeyDepth,
  DEFAULT_RECURRING_EXPENSE_RANGE,
  type RecurringExpenseRange,
} from "./dto";

@Injectable()
export class BuiltInReportsService {
  constructor(
    private spendingReports: SpendingReportsService,
    private incomeReports: IncomeReportsService,
    private comparisonReports: ComparisonReportsService,
    private anomalyReports: AnomalyReportsService,
    private taxRecurringReports: TaxRecurringReportsService,
    private dataQualityReports: DataQualityReportsService,
    private monthlyComparison: MonthlyComparisonService,
    private monthlyCategoryBreakdown: MonthlyCategoryBreakdownService,
    private cashFlowSankey: CashFlowSankeyService,
    private investmentTransactions: InvestmentTransactionsService,
  ) {}

  getSpendingByCategory(
    userId: string,
    startDate: string | undefined,
    endDate: string,
    options?: SpendingByCategoryOptions,
  ): Promise<SpendingByCategoryResponse> {
    return this.spendingReports.getSpendingByCategory(
      userId,
      startDate,
      endDate,
      options,
    );
  }

  getSpendingByPayee(
    userId: string,
    startDate: string | undefined,
    endDate: string,
  ): Promise<SpendingByPayeeResponse> {
    return this.spendingReports.getSpendingByPayee(userId, startDate, endDate);
  }

  getIncomeBySource(
    userId: string,
    startDate: string | undefined,
    endDate: string,
    options: { accountIds?: string[] } = {},
  ): Promise<IncomeBySourceResponse> {
    return this.incomeReports.getIncomeBySource(
      userId,
      startDate,
      endDate,
      options,
    );
  }

  getMonthlySpendingTrend(
    userId: string,
    startDate: string | undefined,
    endDate: string,
  ): Promise<MonthlySpendingTrendResponse> {
    return this.spendingReports.getMonthlySpendingTrend(
      userId,
      startDate,
      endDate,
    );
  }

  /**
   * With `includeRealizedGains`, the window's realized sales are read from the
   * replay the Realized Gains report reads (`getRealizedGains`, which takes a
   * brokerage's linked cash account as the brokerage) over the same accounts,
   * and the response adds them beside the operating figures (issue #3076).
   */
  async getIncomeVsExpenses(
    userId: string,
    startDate: string | undefined,
    endDate: string,
    options?: Omit<IncomeVsExpensesOptions, "realizedSales"> & {
      includeRealizedGains?: boolean;
    },
  ): Promise<IncomeVsExpensesResponse> {
    const { includeRealizedGains, ...rest } = options ?? {};
    // A sale belongs to no category group: under a group filter or the group
    // breakdown its gain would be added to a net that leaves out every other
    // group, so the realized figures are not asked for there.
    const groupScoped =
      (rest.categoryGroupIds?.length ?? 0) > 0 || rest.groupBy !== undefined;
    const realizedSales =
      includeRealizedGains && !groupScoped
        ? (
            await this.investmentTransactions.getRealizedGains(userId, {
              accountIds:
                rest.accountIds && rest.accountIds.length > 0
                  ? rest.accountIds
                  : undefined,
              startDate,
              endDate,
            })
          ).map(realizedSaleOf)
        : undefined;
    return this.incomeReports.getIncomeVsExpenses(userId, startDate, endDate, {
      ...rest,
      ...(realizedSales ? { realizedSales } : {}),
    });
  }

  getCashFlowSankey(
    userId: string,
    startDate: string | undefined,
    endDate: string,
    options?: { accountIds?: string[]; depth?: SankeyDepth },
  ): Promise<CashFlowSankeyResponse> {
    return this.cashFlowSankey.getCashFlowSankey(
      userId,
      startDate,
      endDate,
      options,
    );
  }

  getYearOverYear(
    userId: string,
    window: YearOverYearWindow,
  ): Promise<YearOverYearResponse> {
    return this.comparisonReports.getYearOverYear(userId, window);
  }

  getWeekendVsWeekday(
    userId: string,
    startDate: string | undefined,
    endDate: string,
  ): Promise<WeekendVsWeekdayResponse> {
    return this.comparisonReports.getWeekendVsWeekday(
      userId,
      startDate,
      endDate,
    );
  }

  getSpendingAnomalies(
    userId: string,
    threshold: number = SPENDING_ANOMALY_DEFAULT_THRESHOLD,
    months: number = SPENDING_ANOMALY_DEFAULT_MONTHS,
  ): Promise<SpendingAnomaliesResponse> {
    return this.anomalyReports.getSpendingAnomalies(userId, threshold, months);
  }

  getTaxSummary(userId: string, year: number): Promise<TaxSummaryResponse> {
    return this.taxRecurringReports.getTaxSummary(userId, year);
  }

  /**
   * The Tax Summary as the AI Assistant and the MCP `generate_report`
   * `tax_summary` read it (`tax-summary-llm.ts`): tax year `year`, or the one
   * `today` (the user's day) falls in when it is omitted. A delegate acting
   * for the owner reads every figure and no retirement plan's name.
   */
  async getLlmTaxSummary(
    userId: string,
    year: number | undefined,
    today: string,
  ): Promise<LlmTaxSummary> {
    return toLlmTaxSummary(
      await this.taxRecurringReports.getTaxSummary(userId, year, today),
      undefined,
      { hidePlanNames: isActingForAnotherUser(userId) },
    );
  }

  getRecurringExpenses(
    userId: string,
    minOccurrences: number = 3,
    range: RecurringExpenseRange = DEFAULT_RECURRING_EXPENSE_RANGE,
  ): Promise<RecurringExpensesResponse> {
    return this.taxRecurringReports.getRecurringExpenses(
      userId,
      minOccurrences,
      range,
    );
  }

  getBillPaymentHistory(
    userId: string,
    startDate: string | undefined,
    endDate: string,
  ): Promise<BillPaymentHistoryResponse> {
    return this.taxRecurringReports.getBillPaymentHistory(
      userId,
      startDate,
      endDate,
    );
  }

  getUncategorizedTransactions(
    userId: string,
    startDate: string | undefined,
    endDate: string,
    limit: number = 500,
  ): Promise<UncategorizedTransactionsResponse> {
    return this.dataQualityReports.getUncategorizedTransactions(
      userId,
      startDate,
      endDate,
      limit,
    );
  }

  getDuplicateTransactions(
    userId: string,
    startDate: string | undefined,
    endDate: string,
    sensitivity: "high" | "medium" | "low" = "medium",
  ): Promise<DuplicateTransactionsResponse> {
    return this.dataQualityReports.getDuplicateTransactions(
      userId,
      startDate,
      endDate,
      sensitivity,
    );
  }

  getMonthlyComparison(
    userId: string,
    month: string,
  ): Promise<MonthlyComparisonResponse> {
    return this.monthlyComparison.getMonthlyComparison(userId, month);
  }

  getMonthlyCategoryBreakdown(
    userId: string,
    startDate: string | undefined,
    endDate: string,
    options?: MonthlyCategoryBreakdownOptions,
  ): Promise<MonthlyCategoryBreakdownResponse> {
    return this.monthlyCategoryBreakdown.getMonthlyCategoryBreakdown(
      userId,
      startDate,
      endDate,
      options,
    );
  }
}
