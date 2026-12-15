import { todayYMD } from "../../common/date-utils";
import { SharedReviewService } from "../../shared-expenses/shared-review.service";
import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/server";
import { BuiltInReportsService } from "../../built-in-reports/built-in-reports.service";
import {
  SPENDING_ANOMALY_DEFAULT_MONTHS,
  SPENDING_ANOMALY_DEFAULT_THRESHOLD,
} from "../../built-in-reports/anomaly-reports.service";
import { NetWorthService } from "../../net-worth/net-worth.service";
import {
  resolveUserContext,
  requireScope,
  toolResult,
  toolError,
  safeToolError,
} from "../mcp-context";
import {
  getDefaultDateRange,
  getDefaultPreviousMonth,
  numberArg,
} from "../../common/tool-schemas";
import { CategoriesService } from "../../categories/categories.service";
import {
  resolveCategoryGroupReportOptions,
  withheldPartialCategoryGroups,
} from "../../ai/query/category-group-report-args";
import { generateReportOutput } from "../tool-output-schemas";
import { READ_ONLY } from "../mcp-annotations";

@Injectable()
export class McpReportsTools {
  constructor(
    private readonly sharedReview: SharedReviewService,
    private readonly reportsService: BuiltInReportsService,
    private readonly netWorthService: NetWorthService,
    private readonly categoriesService: CategoriesService,
  ) {}

  register(server: McpServer) {
    server.registerTool(
      "generate_report",
      {
        title: "Generate report",
        annotations: READ_ONLY,
        description:
          "Financial aggregates: prefer over list_transactions for breakdowns, " +
          "anomalies and month comparisons. See `type` for date parameters; " +
          "use compare_periods for arbitrary date ranges. " +
          "tradingCharges is also inside gains.",
        inputSchema: z.object({
          type: z
            .enum([
              "spending_by_category",
              "spending_by_payee",
              "income_vs_expenses",
              "monthly_trend",
              "income_by_source",
              "spending_anomalies",
              "month_comparison",
              "net_worth_history",
              "tax_summary",
            ])
            .describe(
              "The five totals reports use startDate/endDate (default last 30 days); net_worth_history does too (default 12 months). spending_anomalies uses months to find transactions statistically large for their category; an empty list means none. month_comparison uses month: income, category changes, net worth, investments. tax_summary uses year; its `plans` cover their own dates.",
            ),
          startDate: z
            .string()
            .max(10)
            .optional()
            .describe("Start date. See `type` for the per-report default."),
          endDate: z
            .string()
            .max(10)
            .optional()
            .describe("End date. Defaults to today."),
          months: numberArg(z.number().min(1).max(24))
            .optional()
            .describe("spending_anomalies: months of history. Default 6."),
          month: z
            .string()
            .max(7)
            .optional()
            .describe(
              "month_comparison: YYYY-MM. Defaults to the previous complete month.",
            ),
          year: numberArg(z.number().int().min(1900).max(2100))
            .optional()
            .describe(
              "tax_summary: the year its tax year starts. Default current.",
            ),
          categoryGroups: z
            .array(z.string().max(100))
            .max(20)
            .optional()
            .describe(
              'Category group names to keep ("No group" = ungrouped). Only spending_by_category and income_vs_expenses.',
            ),
          groupBy: z
            .enum(["categoryGroup"])
            .optional()
            .describe("categoryGroup adds totals by group (same two reports)."),
        }),
        outputSchema: generateReportOutput,
      },
      async (args, ctx) => {
        const user = resolveUserContext(ctx);
        if (!user) return toolError("No user context");
        const check = requireScope(user.scopes, "read");
        if (check.error) return check.result;

        try {
          if (args.type === "spending_anomalies") {
            // Window and threshold in their own places (audit A26-M34).
            const data = await this.reportsService.getSpendingAnomalies(
              user.userId,
              SPENDING_ANOMALY_DEFAULT_THRESHOLD,
              args.months ?? SPENDING_ANOMALY_DEFAULT_MONTHS,
            );
            return toolResult(
              await this.sharedReview.annotate(user.userId, data),
            );
          }
          if (args.type === "month_comparison") {
            const data = await this.reportsService.getMonthlyComparison(
              user.userId,
              args.month ?? getDefaultPreviousMonth(todayYMD()),
            );
            return toolResult(
              await this.sharedReview.annotate(user.userId, data),
            );
          }
          if (args.type === "net_worth_history") {
            // Dates omitted -> getLlmHistory defaults to the last 12 months.
            const data = await this.netWorthService.getLlmHistory(
              user.userId,
              args.startDate,
              args.endDate,
            );
            return toolResult(
              await this.sharedReview.annotate(user.userId, data),
            );
          }

          const groupScope = await resolveCategoryGroupReportOptions(
            this.categoriesService,
            user.userId,
            args.type,
            args,
          );
          if ("error" in groupScope) return toolError(groupScope.error);
          const groupOptions = groupScope.options;

          if (args.type === "tax_summary") {
            const data = await this.reportsService.getLlmTaxSummary(
              user.userId,
              args.year,
              todayYMD(),
            );
            return toolResult(
              await this.sharedReview.annotate(user.userId, data),
            );
          }

          const defaults = getDefaultDateRange(todayYMD());
          const startDate = args.startDate ?? defaults.startDate;
          const endDate = args.endDate ?? defaults.endDate;
          let data: any;
          switch (args.type) {
            case "spending_by_category":
              data = withheldPartialCategoryGroups(
                await this.reportsService.getSpendingByCategory(
                  user.userId,
                  startDate,
                  endDate,
                  groupOptions,
                ),
              );
              break;
            case "spending_by_payee":
              data = await this.reportsService.getSpendingByPayee(
                user.userId,
                startDate,
                endDate,
              );
              break;
            case "income_vs_expenses":
              data = await this.reportsService.getIncomeVsExpenses(
                user.userId,
                startDate,
                endDate,
                groupOptions,
              );
              break;
            case "monthly_trend":
              data = await this.reportsService.getMonthlySpendingTrend(
                user.userId,
                startDate,
                endDate,
              );
              break;
            case "income_by_source":
              data = await this.reportsService.getIncomeBySource(
                user.userId,
                startDate,
                endDate,
              );
              break;
          }
          return toolResult(
            await this.sharedReview.annotate(user.userId, data),
          );
        } catch (err: unknown) {
          return safeToolError(err);
        }
      },
    );
  }
}
