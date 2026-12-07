import { SharedReviewService } from "../../shared-expenses/shared-review.service";
import { Injectable } from "@nestjs/common";
import { McpServer } from "@modelcontextprotocol/server";
import { TransactionsService } from "../../transactions/transactions.service";
import { TransactionAnalyticsService } from "../../transactions/transaction-analytics.service";
import { resolveUserContext, hasScope } from "../mcp-context";
import { addDaysYMD, todayYMD } from "../../common/date-utils";

/**
 * What a row is, beside its category's name: a transfer leg (a whole leg or a
 * split's transfer line) says so, and its category's type is named, so a
 * Transfer category is read as a transfer between own accounts, never as
 * spending or income (docs/specs/transfer-categories.md section 9).
 */
function flowLabel(
  category: { categoryType?: string } | null | undefined,
  isTransfer: boolean,
): { categoryType?: string; isTransfer?: true } {
  return {
    ...(category?.categoryType ? { categoryType: category.categoryType } : {}),
    ...(isTransfer ? { isTransfer: true as const } : {}),
  };
}

@Injectable()
export class McpRecentTransactionsResource {
  constructor(
    private readonly sharedReview: SharedReviewService,
    private readonly transactionsService: TransactionsService,
    private readonly analyticsService: TransactionAnalyticsService,
  ) {}

  register(server: McpServer) {
    server.registerResource(
      "recent-transactions",
      "monize://recent-transactions",
      {
        // Live data: a cached answer here is a stale figure, not a stale name.
        cacheHint: { ttlMs: 0, cacheScope: "private" },
        title: "Recent transactions",
        description: "Last 30 days of transactions (summarized)",
      },
      async (_uri, ctx) => {
        const user = resolveUserContext(ctx);
        if (!user) {
          return {
            contents: [
              {
                uri: "monize://recent-transactions",
                text: "Error: No user context",
              },
            ],
          };
        }
        if (!hasScope(user.scopes, "read")) {
          return {
            contents: [
              {
                uri: "monize://recent-transactions",
                text: 'Error: Insufficient scope. Requires "read" scope.',
              },
            ],
          };
        }

        try {
          const endDate = todayYMD();
          const startDateStr = addDaysYMD(endDate, -30);

          const [result, summary, totals] = await Promise.all([
            this.transactionsService.findAll(
              user.userId,
              undefined,
              startDateStr,
              endDate,
              undefined,
              undefined,
              1,
              100,
            ),
            // Exclude investment-linked cash transactions so BUY/SELL/
            // DIVIDEND side-effects don't skew the MCP "recent activity"
            // summary with uncategorised spending/income. Both totals also
            // exclude physical asset appraisals, which move no cash
            // (docs/specs/physical-asset-revaluation.md); the listed rows
            // below still show them.
            this.analyticsService.getSummary(
              user.userId,
              undefined,
              startDateStr,
              endDate,
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              true,
              undefined,
              undefined,
              undefined,
              { excludeAssetValueChanges: true },
            ),
            // The summary's totals add each currency's numbers as they stand;
            // these are converted into the default currency at each row's own
            // date, withheld (null) while a pair has no rate.
            this.analyticsService.getLlmFlowTotals(user.userId, {
              startDate: startDateStr,
              endDate,
              excludeTransfers: false,
              excludeAssetValueChanges: true,
            }),
          ]);

          return {
            contents: [
              {
                uri: "monize://recent-transactions",
                mimeType: "application/json",
                text: JSON.stringify(
                  await this.sharedReview.annotate(user.userId, {
                    period: { startDate: startDateStr, endDate },
                    summary: { ...summary, ...totals },
                    // Expand split transactions so each split appears as its
                    // own row with its real category. Split parents have
                    // categoryId NULL by design; returning the parent would
                    // make the AI treat the transaction as uncategorized.
                    recentTransactions: result.data
                      .slice(0, 50)
                      .flatMap((t: any) =>
                        t.isSplit &&
                        Array.isArray(t.splits) &&
                        t.splits.length > 0
                          ? t.splits.map((s: any) => ({
                              date: t.transactionDate,
                              payeeName: t.payeeName,
                              categoryName: s.category?.name,
                              ...flowLabel(s.category, !!s.transferAccountId),
                              amount: Number(s.amount),
                              accountName: t.account?.name,
                              isSplit: true,
                            }))
                          : [
                              {
                                date: t.transactionDate,
                                payeeName: t.payeeName,
                                categoryName: t.category?.name,
                                ...flowLabel(t.category, !!t.isTransfer),
                                amount: Number(t.amount),
                                accountName: t.account?.name,
                              },
                            ],
                      ),
                    total: result.pagination.total,
                  }),
                  null,
                  2,
                ),
              },
            ],
          };
        } catch {
          return {
            contents: [
              {
                uri: "monize://recent-transactions",
                text: "Error: An error occurred while loading recent transactions",
              },
            ],
          };
        }
      },
    );
  }
}
