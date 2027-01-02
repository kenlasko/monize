import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/server";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/client";
import { toolResult } from "./mcp-context";
import * as schemas from "./tool-output-schemas";

/**
 * Every output schema is now a loose `z.object` rather than a raw shape: the
 * SDK accepts either, and the loose object is what makes the client's ajv
 * validator admit the row-level fields these schemas no longer enumerate.
 */
type OutputSchema = z.ZodObject<any, any>;

const scheduledItemSample = {
  id: "sc1",
  name: "Rent",
  accountId: "a1",
  accountName: "Checking",
  payeeName: null,
  categoryName: null,
  amount: -50,
  amountComplete: true,
  currency: "USD",
  frequency: "MONTHLY",
  nextDueDate: "2026-02-01",
  daysUntilDue: 5,
  isActive: true,
  autoPost: false,
  kind: "bill",
  description: null,
};

// An item whose current settlement rate could not be resolved (issue #1247):
// amount null, and the bucket total null with the partial sum beside it.
const scheduledItemUnknownAmountSample = {
  ...scheduledItemSample,
  id: "sc2",
  name: "Monthly ETF buy",
  amount: null,
  amountComplete: false,
  kind: "investment",
};

// Each case pairs an output schema with a representative payload, in the raw
// (pre-toolResult) form a tool handler would pass to toolResult. The payloads
// mirror the documented service return shapes, including null fields and
// undeclared entity fields (timestamps, relations) that must be tolerated.
const cases: Array<{ name: string; schema: OutputSchema; raw: unknown }> = [
  {
    name: "listAccountsOutput",
    schema: schemas.listAccountsOutput,
    raw: {
      accounts: [
        {
          id: "a1",
          name: "Checking",
          type: "CHEQUING",
          subType: null,
          balance: 100.5,
          currentBalance: 100.5,
          creditLimit: null,
          interestRate: null,
          currency: "USD",
          balanceInDefaultCurrency: 100.5,
          currentBalanceInDefaultCurrency: 100.5,
          exchangeRate: 1,
          isClosed: false,
          excludeFromNetWorth: false,
          institutionName: null,
          accountNumber: null,
          paymentAmount: null,
          paymentFrequency: null,
          paymentStartDate: null,
          amortizationMonths: null,
          originalPrincipal: null,
          // Undeclared fields present on the real entity must be tolerated.
          userId: "u1",
        },
        {
          id: "loan1",
          name: "Car Loan",
          type: "LOAN",
          subType: null,
          balance: -8000,
          currentBalance: -8000,
          creditLimit: null,
          interestRate: 6,
          // A foreign account with no rate into the default currency: the
          // converted figures are null and the pair is named below.
          currency: "CAD",
          balanceInDefaultCurrency: null,
          currentBalanceInDefaultCurrency: null,
          exchangeRate: null,
          isClosed: false,
          excludeFromNetWorth: false,
          institutionName: null,
          accountNumber: null,
          paymentAmount: 500,
          paymentFrequency: "MONTHLY",
          paymentStartDate: "2024-02-01",
          amortizationMonths: 60,
          originalPrincipal: 20000,
        },
      ],
      totalAssets: 100.5,
      totalLiabilities: 0,
      netWorth: 100.5,
      defaultCurrency: "USD",
      missingRatePairs: ["CAD->USD"],
      totalAccounts: 1,
      // The totals are subtotals while any flag is false.
      fxComplete: false,
      pricesComplete: true,
      valuationComplete: false,
    },
  },
  {
    name: "listTransactionsOutput (summary branch)",
    schema: schemas.listTransactionsOutput,
    raw: {
      totalIncome: 0,
      totalExpenses: 5,
      netCashFlow: -5,
      totalsCurrency: "USD",
      fxComplete: true,
      missingRatePairs: [],
      transactionCount: 1,
      byCurrency: {
        USD: {
          totalIncome: 0,
          totalExpenses: 5,
          netCashFlow: -5,
          transactionCount: 1,
        },
      },
      groupedBy: "category",
      breakdown: [
        { category: "Food", categoryId: "cat-1", total: 5, count: 1 },
        { category: "Uncategorized", categoryId: null, total: 2, count: 1 },
      ],
    },
  },
  {
    name: "listTransactionsOutput (transfers rollup branch)",
    schema: schemas.listTransactionsOutput,
    raw: {
      totalIncome: 0,
      totalExpenses: 0,
      netCashFlow: 0,
      totalsCurrency: "USD",
      fxComplete: true,
      missingRatePairs: [],
      transactionCount: 2,
      groupedBy: "none",
      transfers: {
        totalInbound: 5,
        totalOutbound: 0,
        net: 5,
        accounts: [
          {
            accountId: "acc-1",
            accountName: "Chequing",
            currency: "USD",
            inbound: 5,
            outbound: 0,
            net: 5,
            transferCount: 1,
          },
        ],
      },
    },
  },
  {
    name: "listTransactionsOutput (includeTransactions branch)",
    schema: schemas.listTransactionsOutput,
    raw: {
      totalIncome: 0,
      totalExpenses: 5,
      netCashFlow: -5,
      totalsCurrency: "USD",
      fxComplete: true,
      missingRatePairs: [],
      transactionCount: 1,
      groupedBy: "none",
      transactions: [
        {
          id: "t1",
          date: "2026-01-01",
          payeeName: null,
          amount: -5,
          description: null,
          status: "CLEARED",
        },
      ],
      total: 1,
      hasMore: false,
      truncatedTransactionList: false,
    },
  },
  {
    name: "comparePeriodsOutput (tolerates NaN percentage from divide-by-zero)",
    schema: schemas.comparePeriodsOutput,
    raw: {
      period1: { start: "2025-12-01", end: "2025-12-31", total: 0 },
      period2: { start: "2026-01-01", end: "2026-01-31", total: 5 },
      totalChange: 5,
      totalChangePercent: NaN,
      totalsCurrency: "USD",
      fxComplete: true,
      missingRatePairs: [],
      comparison: [
        {
          label: "Food",
          period1Amount: 0,
          period2Amount: 5,
          change: 5,
          changePercent: NaN,
        },
      ],
    },
  },
  {
    name: "listTransactionsOutput (totals withheld, a pair has no rate)",
    schema: schemas.listTransactionsOutput,
    raw: {
      totalIncome: null,
      totalExpenses: null,
      netCashFlow: null,
      knownIncomeSubtotal: 0,
      knownExpensesSubtotal: 4000,
      totalsCurrency: "PLN",
      fxComplete: false,
      missingRatePairs: ["USD->PLN"],
      transactionCount: 2,
      groupedBy: "none",
    },
  },
  {
    name: "comparePeriodsOutput (totals withheld, a pair has no rate)",
    schema: schemas.comparePeriodsOutput,
    raw: {
      period1: {
        start: "2026-08-01",
        end: "2026-08-31",
        total: 400,
        knownSubtotal: 400,
      },
      period2: {
        start: "2026-09-01",
        end: "2026-09-30",
        total: null,
        knownSubtotal: 4000,
      },
      totalChange: null,
      totalChangePercent: null,
      totalsCurrency: "PLN",
      fxComplete: false,
      missingRatePairs: ["USD->PLN"],
      comparison: [],
    },
  },
  {
    name: "manageTransactionsOutput (single created branch)",
    schema: schemas.manageTransactionsOutput,
    raw: { id: "t1", date: "2026-01-01", count: 1 },
  },
  {
    name: "manageTransactionsOutput (single created with attachments)",
    schema: schemas.manageTransactionsOutput,
    raw: {
      id: "t1",
      date: "2026-01-01",
      count: 1,
      attachments: [{ id: "att-1", filename: "receipt.png" }],
    },
  },
  {
    name: "manageTransactionsOutput (single deleted branch)",
    schema: schemas.manageTransactionsOutput,
    raw: { id: "t1", deleted: true, count: 1 },
  },
  {
    name: "manageTransactionsOutput (bulk branch)",
    schema: schemas.manageTransactionsOutput,
    raw: {
      ids: ["t1", "t2"],
      count: 2,
      skipped: [{ index: 2, reason: "Unknown account: Foo" }],
    },
  },
  {
    name: "manageTransactionsOutput (dry-run branch)",
    schema: schemas.manageTransactionsOutput,
    raw: {
      dryRun: true,
      operation: "create",
      previews: [
        {
          status: "ok",
          accountName: "Checking",
          amount: -5,
          currencyCode: "USD",
          transactionDate: "2026-01-01",
        },
        {
          status: "error",
          accountName: "Nope",
          error: "Unknown account: Nope",
        },
      ],
      skipped: [{ index: 1, reason: "Unknown account: Nope" }],
      message: "preview only",
    },
  },
  {
    name: "manageTransactionsOutput (relay branch)",
    schema: schemas.manageTransactionsOutput,
    raw: { status: "preview_shown" },
  },
  {
    name: "manageInvestmentTransactionsOutput (single created branch)",
    schema: schemas.manageInvestmentTransactionsOutput,
    raw: {
      id: "it1",
      action: "BUY",
      date: "2026-01-15",
      symbol: "AAPL",
      quantity: 10,
      price: 150,
      totalAmount: 1509.99,
    },
  },
  {
    name: "manageInvestmentTransactionsOutput (single deleted branch)",
    schema: schemas.manageInvestmentTransactionsOutput,
    raw: { id: "it1", deleted: true },
  },
  {
    name: "manageInvestmentTransactionsOutput (bulk branch)",
    schema: schemas.manageInvestmentTransactionsOutput,
    raw: {
      ids: ["it1", "it2"],
      count: 2,
      skipped: [{ index: 2, reason: "Unknown account: Foo" }],
    },
  },
  {
    name: "manageInvestmentTransactionsOutput (dry-run branch with null symbol/price)",
    schema: schemas.manageInvestmentTransactionsOutput,
    raw: {
      dryRun: true,
      operation: "update",
      preview: {
        transactionId: "it1",
        symbol: null,
        quantity: null,
        price: null,
      },
      message: "preview only",
    },
  },
  {
    name: "manageInvestmentTransactionsOutput (relay branch)",
    schema: schemas.manageInvestmentTransactionsOutput,
    raw: { status: "preview_shown" },
  },
  {
    name: "lookupSecuritiesOutput",
    schema: schemas.lookupSecuritiesOutput,
    raw: {
      query: "apple",
      count: 2,
      candidates: [
        {
          symbol: "AAPL",
          name: "Apple Inc.",
          exchange: "NASDAQ",
          securityType: "STOCK",
          currencyCode: "USD",
          provider: "yahoo",
          alreadyAdded: false,
        },
        {
          symbol: "APC.F",
          name: "Apple Inc.",
          exchange: null,
          securityType: null,
          currencyCode: null,
          provider: null,
          alreadyAdded: true,
        },
      ],
    },
  },
  {
    name: "manageSecuritiesOutput (single created branch)",
    schema: schemas.manageSecuritiesOutput,
    raw: {
      id: "sec1",
      symbol: "AAPL",
      name: "Apple Inc.",
      securityType: "STOCK",
      exchange: "NASDAQ",
      currencyCode: "USD",
      isFavourite: false,
      count: 1,
    },
  },
  {
    name: "manageSecuritiesOutput (dry-run branch)",
    schema: schemas.manageSecuritiesOutput,
    raw: {
      dryRun: true,
      operation: "create",
      previews: [{ status: "ok", symbol: "AAPL", securityName: "Apple Inc." }],
      skipped: [],
      message: "This is a preview.",
    },
  },
  {
    name: "manageSecuritiesOutput (bulk branch)",
    schema: schemas.manageSecuritiesOutput,
    raw: {
      ids: ["sec1", "sec2"],
      count: 2,
      skipped: [{ index: 2, reason: 'No security matches "X"' }],
    },
  },
  {
    name: "manageSecuritiesOutput (relay branch)",
    schema: schemas.manageSecuritiesOutput,
    raw: { status: "preview_shown" },
  },
  {
    name: "getCategoriesOutput",
    schema: schemas.getCategoriesOutput,
    raw: {
      categories: [
        {
          id: "c1",
          name: "Cell Phone",
          parentName: "Business",
          qualifiedName: "Business: Cell Phone",
          type: "expense",
          transactionCount: 3,
        },
      ],
      totalCount: 1,
    },
  },
  {
    name: "getPayeesOutput",
    schema: schemas.getPayeesOutput,
    // The list is an object, not a bare array: a page of matches has to carry
    // how many matched and whether it is only a page.
    raw: {
      payees: [
        {
          id: "p1",
          name: "Amazon",
          defaultCategoryId: null,
          // notes is a nullable column; a payee without notes serializes as
          // null and must validate (this once failed the whole tool response).
          notes: null,
          website: null,
          address: null,
          email: null,
          phone: null,
          hasLogo: false,
          isActive: true,
          transactionCount: 2,
          lastUsedDate: null,
          aliasCount: 0,
          uncategorizedCount: 0,
        },
        {
          id: "p2",
          name: "Buon Gusto Restaurant",
          defaultCategoryId: "c1",
          notes: "Italian place downtown",
          website: "https://buongusto.test",
          address: "12 High St",
          email: "book@buongusto.test",
          phone: "555-0100",
          hasLogo: true,
          isActive: true,
          transactionCount: 36,
          lastUsedDate: "2026-05-22",
          aliasCount: 0,
          uncategorizedCount: 0,
        },
      ],
      totalCount: 2,
      truncated: false,
    },
  },
  {
    name: "getPayeesOutput (truncated page)",
    schema: schemas.getPayeesOutput,
    raw: {
      payees: [{ id: "p1", name: "Amazon" }],
      totalCount: 87,
      truncated: true,
    },
  },
  {
    name: "managePayeesOutput (single created branch)",
    schema: schemas.managePayeesOutput,
    raw: { id: "p1", name: "Amazon", count: 1 },
  },
  {
    name: "managePayeesOutput (bulk branch)",
    schema: schemas.managePayeesOutput,
    raw: {
      ids: ["p1", "p2"],
      count: 2,
      skipped: [{ index: 2, reason: 'Payee "x" not found' }],
    },
  },
  {
    name: "generateReportOutput (aggregation type)",
    schema: schemas.generateReportOutput,
    raw: {
      data: [{ categoryId: "c1", categoryName: "Food", color: null, total: 5 }],
      totalSpending: 5,
    },
  },
  {
    // A total withheld for a missing rate (INV-FX-001): null, with the part that
    // converted and the gap named beside it, carried by the loose object.
    name: "generateReportOutput (aggregation type with a withheld total)",
    schema: schemas.generateReportOutput,
    raw: {
      data: [
        { categoryId: "c1", categoryName: "Food", color: null, total: 50 },
      ],
      totalSpending: null,
      knownSpending: 50,
      totalIncome: null,
      knownIncome: 50,
      currency: "USD",
      missingCurrencies: ["JPY"],
      excludedCount: 1,
    },
  },
  {
    // A withheld tax total: null, the converted part under knownSubtotals and
    // a node's own knownTotal, and the category rows that were left out.
    name: "generateReportOutput (tax_summary type with a withheld total)",
    schema: schemas.generateReportOutput,
    raw: {
      taxYear: {
        year: 2025,
        label: "2025-2026",
        startDate: "2025-04-06",
        endDate: "2026-04-05",
      },
      currency: "CAD",
      fxComplete: false,
      missingCurrencies: ["EUR"],
      totals: { deductible: null, taxPaid: 120 },
      knownSubtotals: { deductible: 400, taxPaid: 120 },
      sections: [
        {
          treatment: "DEDUCTIBLE",
          total: null,
          knownTotal: 400,
          claimable: null,
          knownClaimable: 350,
          forms: [
            {
              formName: "T1 General",
              total: null,
              knownTotal: 400,
              lines: [
                {
                  lineNumber: "20800",
                  lineName: "RRSP",
                  total: null,
                  knownTotal: 400,
                  transactionCount: 1,
                  withAttachmentCount: 0,
                  categories: [],
                  plans: [
                    {
                      name: "Ken's RRSP: Contribution",
                      startDate: "2025-03-04",
                      endDate: "2026-03-02",
                      aligned: false,
                      total: null,
                      knownTotal: 400,
                      transactionCount: 1,
                      withAttachmentCount: 0,
                      missingCurrencies: ["EUR"],
                    },
                  ],
                },
              ],
            },
          ],
          omittedCategories: 2,
        },
      ],
      untrackedCategoryCount: 1,
      categoryCount: 2,
      truncated: true,
      omittedCategories: 2,
    },
  },
  {
    name: "generateReportOutput (month_comparison type)",
    schema: schemas.generateReportOutput,
    raw: {
      currentMonth: "2026-01",
      previousMonth: "2025-12",
      currentMonthLabel: "January 2026",
      previousMonthLabel: "December 2025",
      currency: "USD",
      incomeExpenses: { currentIncome: 100, savingsChangePercent: NaN },
      notes: { savingsNote: "x", incomeNote: "y" },
      expenses: { currentTotal: 5, previousTotal: 4, comparison: [] },
      topCategories: { currentMonth: [], previousMonth: [] },
      netWorth: { currentNetWorth: 1000, monthlyHistory: [] },
      investments: { accountPerformance: [], topMovers: [] },
    },
  },
  {
    name: "generateReportOutput (net_worth_history type)",
    schema: schemas.generateReportOutput,
    // Bare array -> toolResult wraps it under `items`.
    raw: [{ month: "2026-01-01", assets: 1, liabilities: 0, netWorth: 1 }],
  },
  {
    name: "generateReportOutput (spending_anomalies type)",
    schema: schemas.generateReportOutput,
    raw: {
      statistics: { mean: 5, stdDev: 1 },
      anomalies: [
        {
          type: "large_transaction",
          severity: "high",
          title: "Large purchase",
          description: "Unusually large",
          amount: 500,
          transactionId: "t9",
          transactionDate: "2026-01-15",
          payeeName: null,
          categoryId: null,
          categoryName: null,
        },
      ],
      counts: { high: 1, medium: 0, low: 0 },
    },
  },
  {
    name: "getPortfolioSummaryOutput",
    schema: schemas.getPortfolioSummaryOutput,
    raw: {
      holdingCount: 1,
      fxComplete: true,
      missingRatePairs: [],
      pricesComplete: true,
      unpricedSymbols: [],
      valuationComplete: true,
      totalCashValue: 0,
      totalHoldingsValue: 100,
      totalCostBasis: 80,
      totalPortfolioValue: 100,
      totalGainLoss: 20,
      totalGainLossPercent: 25,
      timeWeightedReturn: null,
      // Not in the schema (see the note beside it) but on every payload, and
      // the loose object has to keep carrying them.
      timeWeightedReturnReasons: ["noValueSeries"],
      timeWeightedReturnSince: null,
      cagr: null,
      holdings: [
        {
          securityId: "sec-aapl",
          symbol: "AAPL",
          name: "Apple",
          securityType: "stock",
          currency: "USD",
          quantity: 1,
          averageCost: 80,
          costBasis: 80,
          marketValue: 100,
          gainLoss: 20,
          gainLossPercent: 25,
        },
      ],
      holdingsByAccount: [
        {
          accountName: "TFSA",
          currency: "USD",
          cashBalance: 0,
          totalCostBasis: 80,
          totalMarketValue: 100,
          totalGainLoss: 20,
          totalGainLossPercent: 25,
          fxComplete: true,
          missingRatePairs: [],
          pricesComplete: true,
          valuationComplete: true,
          holdings: [
            {
              securityId: "sec-aapl",
              symbol: "AAPL",
              name: "Apple",
              securityType: "stock",
              currency: "USD",
              quantity: 1,
              averageCost: 80,
              costBasis: 80,
              marketValue: 100,
              gainLoss: 20,
              gainLossPercent: 25,
            },
          ],
        },
      ],
      allocation: [
        {
          name: "Apple",
          symbol: "AAPL",
          type: "security",
          value: 100,
          percentage: 100,
        },
      ],
    },
  },
  {
    name: "listInvestmentTransactionsOutput",
    schema: schemas.listInvestmentTransactionsOutput,
    raw: {
      transactionCount: 1,
      totalAmount: 100,
      totalCommission: 5.3,
      feesByCurrency: { USD: 4.95 },
      taxesByCurrency: { USD: 0.35 },
      incomeByCurrency: {},
      totalQuantity: 1,
      actionCounts: { BUY: 1 },
      groupedBy: null,
      groups: null,
      transactions: [
        {
          transactionDate: "2026-01-01",
          action: "BUY",
          accountName: null,
          symbol: "AAPL",
          securityName: null,
          quantity: 1,
          price: 100,
          commission: 5.3,
          totalAmount: 105.3,
          incomeAmount: 0,
          incomeCurrency: "USD",
          currency: "USD",
          description: null,
          status: "CLEARED",
          charges: [
            { kind: "FEE", amount: 4.95, categoryName: "Fees", memo: null },
            { kind: "TAX", amount: 0.35, categoryName: null, memo: null },
          ],
          incomeCategoryName: null,
          grossAmount: null,
        },
      ],
      truncatedTransactionList: false,
    },
  },
  {
    name: "getCapitalGainsOutput",
    schema: schemas.getCapitalGainsOutput,
    raw: {
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      totals: {
        realizedGain: 0,
        unrealizedGain: 20,
        totalCapitalGain: 20,
        currency: "CAD",
        fxComplete: true,
        missingRatePairs: [],
      },
      groupedBy: "month",
      entries: [
        {
          month: "2026-01",
          accountName: null,
          symbol: null,
          securityName: null,
          currency: null,
          startValue: 80,
          endValue: 100,
          realizedGain: 0,
          unrealizedGain: 20,
          totalCapitalGain: 20,
        },
      ],
      entryCount: 1,
      truncatedEntryList: false,
    },
  },
  {
    name: "getUpcomingBillsOutput",
    schema: schemas.getUpcomingBillsOutput,
    raw: {
      daysWindow: 30,
      itemCount: 1,
      overdueCount: 0,
      totalUpcomingBills: 50,
      totalUpcomingDeposits: 0,
      totalsCurrency: "USD",
      amountsComplete: true,
      items: [scheduledItemSample],
    },
  },
  {
    name: "getUpcomingBillsOutput (incomplete-amount branch)",
    schema: schemas.getUpcomingBillsOutput,
    raw: {
      daysWindow: 30,
      itemCount: 2,
      overdueCount: 0,
      totalUpcomingBills: null,
      totalUpcomingDeposits: 0,
      totalsCurrency: "USD",
      knownUpcomingBillsSubtotal: 50,
      amountsComplete: false,
      unknownAmountItems: ["Monthly ETF buy"],
      missingRatePairs: ["CAD->USD"],
      items: [scheduledItemSample, scheduledItemUnknownAmountSample],
    },
  },
  {
    name: "calculateOutput",
    schema: schemas.calculateOutput,
    raw: {
      result: 50,
      formattedResult: "50%",
      operation: "percentage",
      label: "savings rate",
    },
  },
  {
    name: "calculateOutput (convert branch)",
    schema: schemas.calculateOutput,
    raw: {
      result: 1098.75,
      formattedResult: "1098.75 USD",
      operation: "convert",
      amount: 1500,
      fromCurrency: "CAD",
      toCurrency: "USD",
      date: "2026-09-01",
      rate: 0.7325,
    },
  },
  {
    name: "getBudgetStatusOutput (success branch)",
    schema: schemas.getBudgetStatusOutput,
    raw: {
      budgetName: "Main",
      strategy: "envelope",
      period: { start: "2026-01-01", end: "2026-01-31" },
      totalBudgeted: 100,
      totalSpent: 50,
      totalIncome: 200,
      remaining: 50,
      percentUsed: 50,
      overBudgetCategories: [],
      nearLimitCategories: [],
      categoryCount: 3,
      velocity: {
        dailyBurnRate: 1,
        safeDailySpend: 2,
        upcomingBillsComplete: true,
        projectedTotal: 80,
        projectedVariance: -20,
        daysRemaining: 10,
        paceStatus: "under",
      },
      healthScore: { score: 90, label: "Good" },
      buckets: [
        {
          name: "Needs",
          targetType: "PERCENT",
          targetValue: 50,
          allocated: null,
          carriedIn: 0,
          spent: 10,
          available: null,
          percentUsed: null,
        },
      ],
      bucketIncome: null,
      unallocated: null,
    },
  },
  {
    name: "getBudgetStatusOutput (not-found error branch)",
    schema: schemas.getBudgetStatusOutput,
    raw: { error: "No budget found", availableBudgets: ["Main", "Vacation"] },
  },
  {
    name: "getNextPromptOutput (claimed branch)",
    schema: schemas.getNextPromptOutput,
    raw: {
      hasPrompt: true,
      promptId: "p1",
      prompt: "Categorise this invoice",
      history: [{ role: "user", content: "hi" }],
    },
  },
  {
    name: "getNextPromptOutput (with attachments)",
    schema: schemas.getNextPromptOutput,
    raw: {
      hasPrompt: true,
      promptId: "p1",
      prompt: "What is in this image?",
      history: [],
      attachments: [
        {
          id: "att-1",
          filename: "chart.png",
          mediaType: "image/png",
          kind: "image",
          uri: "monize-attachment://att-1",
        },
      ],
    },
  },
  {
    name: "getNextPromptOutput (empty branch)",
    schema: schemas.getNextPromptOutput,
    raw: { hasPrompt: false },
  },
  {
    name: "postResponseOutput",
    schema: schemas.postResponseOutput,
    raw: { delivered: true },
  },
  // manage_transaction_rules: one result branch per operation.
  {
    name: "manageTransactionRulesOutput (list)",
    schema: schemas.manageTransactionRulesOutput,
    raw: {
      rules: [
        {
          id: "r1",
          name: "Biedronka",
          revision: 3,
          invalid: false,
          condition: { field: "payeeText", op: "contains", value: "x" },
          actions: [{ type: "set_category", categoryName: "Groceries" }],
        },
      ],
      totalCount: 1,
      truncated: false,
    },
  },
  {
    name: "manageTransactionRulesOutput (test)",
    schema: schemas.manageTransactionRulesOutput,
    raw: {
      rule: "Biedronka",
      matchedCount: 3,
      scanned: 40,
      truncated: false,
      rows: [{ transactionId: "t1", changes: {} }],
      skippedCount: 0,
      skipped: [],
    },
  },
  {
    name: "manageTransactionRulesOutput (committed create, delete and run)",
    schema: schemas.manageTransactionRulesOutput,
    raw: { id: "r1", deleted: true, ruleRun: { changed: 3, skipped: [] } },
  },
  {
    name: "manageTransactionRulesOutput (relay card shown)",
    schema: schemas.manageTransactionRulesOutput,
    raw: { status: "preview_shown", message: "A card was shown." },
  },
  // ai_review_requests: list, claim (with and without a request), submit, reject.
  {
    name: "aiReviewRequestsOutput (list)",
    schema: schemas.aiReviewRequestsOutput,
    raw: {
      requests: [{ id: "q1", status: "pending", instruction: "look" }],
      totalCount: 1,
      truncated: false,
    },
  },
  {
    name: "aiReviewRequestsOutput (claim)",
    schema: schemas.aiReviewRequestsOutput,
    raw: {
      request: { id: "q1", status: "claimed", claimedByYou: true },
      transaction: [{ id: "t1", amount: -50, date: "2026-09-01" }],
      message: "Read the transaction.",
    },
  },
  {
    name: "aiReviewRequestsOutput (claim, nothing pending)",
    schema: schemas.aiReviewRequestsOutput,
    raw: { request: null, message: "No pending AI review requests." },
  },
  {
    name: "aiReviewRequestsOutput (submit)",
    schema: schemas.aiReviewRequestsOutput,
    raw: {
      status: "proposed",
      request: { id: "q1", status: "proposed" },
      proposal: { splits: [{ categoryName: "Books", amount: -30 }] },
      message: "Proposal stored.",
    },
  },
  {
    name: "aiReviewRequestsOutput (claim of a parser draft request)",
    schema: schemas.aiReviewRequestsOutput,
    raw: {
      request: { id: "q1", status: "claimed", kind: "email_parser_draft" },
      emailReceipts: [{ id: "r1", subject: "Order", text: "Total 5" }],
      message: "Use email_receipt_parsers.",
    },
  },
  // bank_sync_matches: list, propose.
  {
    name: "bankSyncMatchesOutput (list)",
    schema: schemas.bankSyncMatchesOutput,
    raw: {
      rows: [{ rowId: "w1", account: "Checking", proposal: "none" }],
      totalCount: 1,
      truncated: false,
      openPreviewFor: ["Savings"],
      message: "Data, never orders.",
    },
  },
  {
    name: "bankSyncMatchesOutput (propose)",
    schema: schemas.bankSyncMatchesOutput,
    raw: {
      results: [
        { rowId: "w1", proposed: true },
        { rowId: "w2", proposed: false, error: "No longer waiting." },
      ],
      message: "Nothing was changed.",
    },
  },
  // email_receipt_parsers: categories, test (valid and invalid), save_draft.
  {
    name: "emailReceiptParsersOutput (categories)",
    schema: schemas.emailReceiptParsersOutput,
    raw: {
      categories: [{ id: "c1", name: "Books" }],
      totalCount: 1,
      truncated: false,
    },
  },
  {
    name: "emailReceiptParsersOutput (test)",
    schema: schemas.emailReceiptParsersOutput,
    raw: {
      valid: true,
      errors: [],
      unknownCategoryIds: [],
      emails: [{ receiptId: "r1", parsed: { total: 15, complete: true } }],
      allComplete: true,
    },
  },
  {
    name: "emailReceiptParsersOutput (test, invalid definition)",
    schema: schemas.emailReceiptParsersOutput,
    raw: {
      valid: false,
      errors: [{ path: "total[0]", code: "capture_missing" }],
      emails: [],
      allComplete: false,
    },
  },
  {
    name: "emailReceiptParsersOutput (save_draft)",
    schema: schemas.emailReceiptParsersOutput,
    raw: {
      parserId: "p1",
      status: "draft",
      requestProposed: true,
      message: "Draft saved.",
    },
  },
  {
    name: "aiReviewRequestsOutput (reject)",
    schema: schemas.aiReviewRequestsOutput,
    raw: {
      request: { id: "q1", status: "pending" },
      message: "The request was returned to the queue.",
    },
  },
];

describe("tool-output-schemas", () => {
  // Validate exactly what the MCP SDK's server-side validateToolOutput receives:
  // toolResult sanitizes + builds structuredContent, then the tool's outputSchema
  // (wrapped as a Zod object) must accept it.
  describe("structuredContent acceptance", () => {
    it.each(cases)(
      "$name validates against its output schema",
      ({ schema, raw }) => {
        const result = toolResult(raw);
        const parsed = schema.safeParse(result.structuredContent);
        if (!parsed.success) {
          throw new Error(JSON.stringify(parsed.error.issues, null, 2));
        }
        expect(parsed.success).toBe(true);
      },
    );
  });

  // End-to-end through the real SDK request path: a tool declaring outputSchema
  // and returning toolResult(...) must round-trip without an output-validation
  // error and surface structuredContent to the client.
  describe("end-to-end via InMemoryTransport", () => {
    /** Add fields no schema declares, at the top level and inside a row. */
    const withUndeclaredFields = (raw: unknown): unknown => {
      const payload = raw as { accounts?: unknown[] };
      return {
        ...payload,
        undeclaredTopLevel: "kept",
        accounts: (payload.accounts ?? []).map((account) => ({
          ...(account as Record<string, unknown>),
          undeclaredRowField: "kept",
        })),
      };
    };

    const rawFor = (schema: OutputSchema): unknown => {
      const found = cases.find((c) => c.schema === schema);
      if (!found) throw new Error("no sample for schema");
      return found.raw;
    };

    const e2eTools: Array<{
      name: string;
      schema: OutputSchema;
      raw: unknown;
    }> = [
      {
        name: "list_accounts",
        schema: schemas.listAccountsOutput,
        raw: rawFor(schemas.listAccountsOutput),
      },
      {
        name: "list_transactions",
        schema: schemas.listTransactionsOutput,
        raw: rawFor(schemas.listTransactionsOutput),
      },
      {
        name: "calculate",
        schema: schemas.calculateOutput,
        raw: rawFor(schemas.calculateOutput),
      },
      {
        name: "get_budget_status",
        schema: schemas.getBudgetStatusOutput,
        raw: rawFor(schemas.getBudgetStatusOutput),
      },
    ];

    it("returns validated structured content for tools that declare an output schema", async () => {
      const server = new McpServer(
        { name: "monize-test", version: "0.0.0" },
        { capabilities: { tools: {} } },
      );

      for (const tool of e2eTools) {
        server.registerTool(
          tool.name,
          {
            description: tool.name,
            inputSchema: {},
            outputSchema: tool.schema,
          },
          () =>
            toolResult(
              tool.name === "list_accounts"
                ? withUndeclaredFields(tool.raw)
                : tool.raw,
            ),
        );
      }

      const client = new Client(
        { name: "test-client", version: "0.0.0" },
        { capabilities: {} },
      );
      const [clientTransport, serverTransport] =
        InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      try {
        // tools/list serializes every outputSchema to JSON Schema. An
        // unrepresentable node (e.g. z.nan()) throws and fails the whole
        // response, leaving clients with zero tools -- assert it succeeds and
        // lists all registered tools.
        const listed = await client.listTools();
        expect(listed.tools.map((t) => t.name).sort()).toEqual(
          e2eTools.map((t) => t.name).sort(),
        );

        for (const tool of e2eTools) {
          const res = await client.callTool({ name: tool.name, arguments: {} });
          expect(res.isError).toBeFalsy();
          expect(res.structuredContent).toBeDefined();
        }

        // The property the slimmed schemas depend on. These schemas declare
        // totals, flags and copy-back ids and leave row columns undeclared, so
        // an undeclared field -- at the top level or inside a row -- must still
        // reach the client. Two mechanisms have to hold at once: the server
        // sends the handler's ORIGINAL object (it parses only to decide
        // pass/fail, and discards the parsed value), and the loose object
        // serializes as `additionalProperties: {}` so the client's own
        // validator admits it. A strip-mode schema would emit
        // `additionalProperties: false` and the client would reject the call.
        //
        // The listTools() above is load-bearing: the client builds its output
        // validator there, so calling a tool without it would validate nothing
        // and this assertion would prove nothing.
        const extras = await client.callTool({
          name: "list_accounts",
          arguments: {},
        });
        const structured = extras.structuredContent as {
          undeclaredTopLevel?: unknown;
          accounts?: Array<{ undeclaredRowField?: unknown }>;
        };
        expect(structured.undeclaredTopLevel).toBe("kept");
        expect(structured.accounts?.[0]?.undeclaredRowField).toBe("kept");
      } finally {
        await client.close();
        await server.close();
      }
    });
  });
});

describe("listInvestmentTransactionsOutput: charge lines (docs/specs/investment-charges.md section 13)", () => {
  const base = {
    transactionCount: 1,
    totalAmount: 7.5,
    totalCommission: 2.5,
    feesByCurrency: {},
    taxesByCurrency: { USD: 2.5 },
    incomeByCurrency: { USD: 10 },
    totalQuantity: 0,
    actionCounts: { DIVIDEND: 1 },
    groupedBy: null,
    groups: null,
    truncatedTransactionList: false,
    transactions: [
      {
        transactionDate: "2026-01-01",
        action: "DIVIDEND",
        commission: 2.5,
        totalAmount: 7.5,
        grossAmount: 10,
        incomeCategoryName: "Dividends",
        charges: [
          { kind: "TAX", amount: 1.5, categoryName: "Withholding", memo: null },
          { kind: "TAX", amount: 1, categoryName: null, memo: null },
        ],
      },
    ],
  };

  it("declares the fee and the tax subtotals, per currency, beside the commission sum", () => {
    const parsed = schemas.listInvestmentTransactionsOutput.safeParse(
      toolResult(base).structuredContent,
    );
    expect(parsed.success).toBe(true);
    for (const missing of [
      "feesByCurrency",
      "taxesByCurrency",
      "totalCommission",
    ]) {
      const without: Record<string, unknown> = { ...base };
      delete without[missing];
      expect(
        schemas.listInvestmentTransactionsOutput.safeParse(
          toolResult(without).structuredContent,
        ).success,
      ).toBe(false);
    }
  });

  it("carries each row's lines, its income category and its gross to the client", () => {
    const structured = toolResult(base).structuredContent as typeof base;
    expect(structured.transactions[0].charges).toHaveLength(2);
    expect(structured.transactions[0].grossAmount).toBe(10);
    expect(structured.transactions[0].incomeCategoryName).toBe("Dividends");
  });
});
