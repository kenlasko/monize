import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { CategoriesModule } from "@/categories/categories.module";
import { investmentCategoryPostingsSql } from "@/common/investment-category-postings";
import { FxConversion } from "@/common/fx-conversion";
import { withUserContext } from "@/common/db/with-context";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { InvestmentChargeKind } from "@/securities/entities/investment-transaction-charge.entity";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { settlePendingPriceWrites } from "@/securities/security-price.service";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { Budget, BudgetType } from "@/budgets/entities/budget.entity";
import { BudgetCategory } from "@/budgets/entities/budget-category.entity";
import { queryCategorySpending } from "@/budgets/budget-spending.util";
import { IncomeReportsService } from "@/built-in-reports/income-reports.service";
import { AnomalyReportsService } from "@/built-in-reports/anomaly-reports.service";
import { CashFlowSankeyService } from "@/built-in-reports/cash-flow-sankey.service";
import { ComparisonReportsService } from "@/built-in-reports/comparison-reports.service";
import { BudgetGeneratorService } from "@/budgets/budget-generator.service";
import { InsightsAggregatorService } from "@/ai/insights/insights-aggregator.service";
import { MonthlyCategoryBreakdownService } from "@/built-in-reports/monthly-category-breakdown.service";
import { ReportCurrencyService } from "@/built-in-reports/report-currency.service";
import { SpendingReportsService } from "@/built-in-reports/spending-reports.service";
import { TaxRecurringReportsService } from "@/built-in-reports/tax-recurring-reports.service";
import { CategoriesService } from "@/categories/categories.service";
import { CategoryDetailService } from "@/categories/category-detail.service";
import { withScopedDb } from "@/common/db/scoped-db";
import {
  CustomReport,
  DirectionFilter,
  GroupByType,
  MetricType,
  ReportViewType,
  TimeframeType,
} from "@/reports/entities/custom-report.entity";
import { ReportsService } from "@/reports/reports.service";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { TransactionAnalyticsService } from "@/transactions/transaction-analytics.service";

import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { stubFxProviders } from "../helpers/fx-provider-stub";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

const FEE = InvestmentChargeKind.FEE;
const TAX = InvestmentChargeKind.TAX;

/**
 * `investmentCategoryPostingsSql` against PostgreSQL, through the real writer
 * (`docs/specs/investment-charges.md` section 9, INV-CHARGE-005): one posting
 * per categorized line and per categorized distribution, signed as the ledger
 * is, in the settlement currency at the row's own rate, none for a VOID row or
 * an uncategorized line.
 */
describe("investment category postings (integration)", () => {
  let module: TestingModule;
  let service: InvestmentTransactionsService;
  let dataSource: DataSource;
  let userId: string;
  let brokerageId: string;
  let cashId: string;
  let securityId: string;
  let feeCategoryId: string;
  let taxCategoryId: string;
  let incomeCategoryId: string;
  let fxProviders: ReturnType<typeof stubFxProviders>;

  const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  interface PostingRow {
    investment_transaction_id: string;
    charge_id: string | null;
    account_id: string;
    transaction_date: string;
    category_id: string;
    amount: number | null;
    currency_code: string;
    original_currency_code: string | null;
    exchange_rate: string;
    basis_charge: boolean;
    posting_kind: string;
    action: string;
  }

  const postings = async (): Promise<PostingRow[]> =>
    (
      await dataSource.query(
        `SELECT p.investment_transaction_id, p.charge_id, p.account_id,
              TO_CHAR(p.transaction_date, 'YYYY-MM-DD') AS transaction_date,
              p.category_id, p.amount::text AS amount, p.currency_code,
              p.original_currency_code, p.exchange_rate::text AS exchange_rate,
              p.basis_charge, p.posting_kind, p.action
         FROM ${investmentCategoryPostingsSql()} p
        WHERE p.user_id = $1
        ORDER BY p.transaction_date, p.posting_kind, p.amount`,
        [userId],
      )
    ).map((row: PostingRow & { amount: string | null }) => ({
      ...row,
      amount: row.amount === null ? null : Number(row.amount),
    }));

  const buy = (extra: Record<string, unknown> = {}) =>
    asUser(() =>
      service.create(userId, {
        accountId: brokerageId,
        action: InvestmentAction.BUY,
        transactionDate: "2026-01-15",
        securityId,
        quantity: 10,
        price: 500,
        charges: [
          { kind: FEE, amount: 4.95, categoryId: feeCategoryId },
          { kind: FEE, amount: 0.35, categoryId: feeCategoryId },
          { kind: TAX, amount: 15, categoryId: taxCategoryId },
        ],
        ...extra,
      }),
    );

  const dividend = (extra: Record<string, unknown> = {}) =>
    asUser(() =>
      service.create(userId, {
        accountId: brokerageId,
        action: InvestmentAction.DIVIDEND,
        transactionDate: "2026-02-15",
        securityId,
        price: 10,
        charges: [
          { kind: TAX, amount: 1.5, categoryId: taxCategoryId },
          { kind: TAX, amount: 0.94, categoryId: taxCategoryId },
          { kind: TAX, amount: 0.06 },
        ],
        incomeCategoryId,
        ...extra,
      }),
    );

  beforeAll(async () => {
    module = await createIntegrationModule([
      SecuritiesModule,
      CategoriesModule,
    ]);
    // No live rate provider: a write that finds no stored rate would otherwise
    // fetch one over the network and can outlast the test's timeout (#3128).
    // The stub answers USD/CAD the day before the reinvestment below.
    fxProviders = stubFxProviders(module, [
      { from: "USD", to: "CAD", date: "2026-03-14", rate: 1.4 },
    ]);
    service = module.get(InvestmentTransactionsService);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await settlePendingPriceWrites();
    await module.close();
  });

  beforeEach(async () => {
    fxProviders.dailySeries.mockClear();
    await cleanTables(dataSource, [
      "action_history",
      "holdings",
      "investment_transaction_charges",
      "investment_transactions",
      "securities",
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "payees",
      "monthly_account_balances",
      "exchange_rates",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2), ('CAD', 'Canadian Dollar', 'CA$', 2)
       ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;

    const cash = await createTestAccount(dataSource, userId, {
      name: "Brokerage Cash",
      openingBalance: 100000,
      currentBalance: 100000,
    });
    await dataSource.manager.update(Account, cash.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
    });
    cashId = cash.id;
    const brokerage = await createTestAccount(dataSource, userId, {
      name: "Brokerage",
      openingBalance: 0,
      currentBalance: 0,
    });
    await dataSource.manager.update(Account, brokerage.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: cashId,
    });
    brokerageId = brokerage.id;

    securityId = (
      await asUser(() =>
        module.get(SecuritiesService).create(userId, {
          symbol: "GEV",
          name: "GE Vernova",
          securityType: "STOCK" as never,
          currencyCode: "USD",
        } as never),
      )
    ).id;

    feeCategoryId = (
      await createTestCategory(dataSource, userId, {
        name: "Brokerage fees",
        categoryType: "expense",
      })
    ).id;
    taxCategoryId = (
      await createTestCategory(dataSource, userId, {
        name: "Withholding tax",
        categoryType: "expense",
      })
    ).id;
    incomeCategoryId = (
      await createTestCategory(dataSource, userId, {
        name: "Dividends",
        categoryType: "income",
      })
    ).id;
  });

  it("posts each categorized charge out and a categorized distribution's gross in, on the cash account", async () => {
    const bought = await buy();
    const paid = await dividend();

    const rows = await postings();
    expect(
      rows.map((row) => [
        row.posting_kind,
        row.category_id,
        row.amount,
        row.basis_charge,
      ]),
    ).toEqual([
      ["FEE", feeCategoryId, -4.95, true],
      ["FEE", feeCategoryId, -0.35, true],
      ["TAX", taxCategoryId, -15, true],
      // The dividend's charges are in no basis: no double view.
      ["INCOME", incomeCategoryId, 10, false],
      ["TAX", taxCategoryId, -1.5, false],
      ["TAX", taxCategoryId, -0.94, false],
    ]);
    // The uncategorized 0.06 posts nothing; it is no Uncategorized bucket.
    expect(rows).toHaveLength(6);
    for (const row of rows) {
      expect(row.account_id).toBe(cashId);
      expect(row.currency_code).toBe("USD");
      expect(row.original_currency_code).toBeNull();
    }
    expect(
      rows
        .filter((row) => row.investment_transaction_id === bought.id)
        .map((row) => row.transaction_date),
    ).toEqual(["2026-01-15", "2026-01-15", "2026-01-15"]);
    expect(
      rows.filter((row) => row.investment_transaction_id === paid.id),
    ).toHaveLength(3);
  });

  it("6.6: converts each posting at the row's own rate, never the market's", async () => {
    await dataSource.manager.update(Account, cashId, { currencyCode: "CAD" });
    await dataSource.manager.update(Account, brokerageId, {
      currencyCode: "CAD",
    });
    await dataSource.query(
      `INSERT INTO exchange_rates (from_currency, to_currency, rate, rate_date)
       VALUES ('USD', 'CAD', 1.4100, '2026-01-15')`,
    );
    await buy({ exchangeRate: 1.36 });
    await dividend({ exchangeRate: 1.36 });

    const rows = await postings();
    expect(rows.map((row) => [row.posting_kind, row.amount])).toEqual([
      ["FEE", -6.732],
      ["FEE", -0.476],
      ["TAX", -20.4],
      ["INCOME", 13.6],
      ["TAX", -2.04],
      ["TAX", -1.2784],
    ]);
    for (const row of rows) {
      expect(row.currency_code).toBe("CAD");
      // The row's own rate travels with it, so a report in USD converts the
      // posting back at 1.36 rather than at a market rate.
      expect(row.original_currency_code).toBe("USD");
      expect(Number(row.exchange_rate)).toBe(1.36);
    }
  });

  // Issue #3353: a Money import keeps a redemption's interest category on the
  // companion, the one writer that sets it, so it is set as the import does.
  it("posts a redemption's accrued interest as the redemption: its cash account, its rate, its id", async () => {
    await dataSource.manager.update(Account, cashId, { currencyCode: "CAD" });
    await buy({ charges: [], exchangeRate: 1.3 });
    const redeemed = await asUser(() =>
      service.create(userId, {
        accountId: brokerageId,
        action: InvestmentAction.REDEEM,
        transactionDate: "2026-02-20",
        securityId,
        quantity: 10,
        price: 500,
        accruedInterest: 8,
        exchangeRate: 1.36,
        charges: [{ kind: FEE, amount: 2, categoryId: feeCategoryId }],
      }),
    );
    // The rate of an adopted funding row is written on the redemption alone.
    await dataSource.query(
      `UPDATE investment_transactions
          SET income_category_id = $1, exchange_rate = 1
        WHERE linked_transaction_id = $2`,
      [incomeCategoryId, redeemed.id],
    );

    const settled = {
      investment_transaction_id: redeemed.id,
      account_id: cashId,
      currency_code: "CAD",
      original_currency_code: "USD",
    };
    expect(await postings()).toEqual([
      expect.objectContaining({
        ...settled,
        posting_kind: "FEE",
        category_id: feeCategoryId,
        amount: -2.72,
      }),
      expect.objectContaining({
        ...settled,
        posting_kind: "INCOME",
        action: "INTEREST",
        category_id: incomeCategoryId,
        amount: 10.88,
      }),
    ]);

    // An edit of the redemption re-amounts the interest and keeps its category.
    await asUser(() =>
      service.update(userId, redeemed.id, { accruedInterest: 10 }),
    );
    expect(
      (await postings()).map((row) => [row.category_id, row.amount]),
    ).toEqual([
      [feeCategoryId, -2.72],
      [incomeCategoryId, 13.6],
    ]);
  });

  describe("spec section 12: a cash-moving row that stores no positive rate", () => {
    const zeroRate = async () => {
      await dataSource.manager.update(Account, cashId, { currencyCode: "CAD" });
      await dataSource.manager.update(Account, brokerageId, {
        currencyCode: "CAD",
      });
      const paid = await dividend({ exchangeRate: 1.36 });
      // As a file import can leave it: the API refuses a rate that is not
      // positive.
      await dataSource.query(
        `UPDATE investment_transactions SET exchange_rate = 0 WHERE id = $1`,
        [paid.id],
      );
    };

    it("posts in the security's currency rather than a NULL or a zero", async () => {
      await zeroRate();
      const rows = await postings();
      expect(rows.map((row) => [row.posting_kind, row.amount])).toEqual([
        ["INCOME", 10],
        ["TAX", -1.5],
        ["TAX", -0.94],
      ]);
      for (const row of rows) {
        expect(row.currency_code).toBe("USD");
        expect(row.original_currency_code).toBeNull();
      }
    });

    it("withholds a category figure whose posting has no rate into the reporting currency", async () => {
      await zeroRate();
      await dataSource.query(
        `INSERT INTO currencies (code, name, symbol, decimal_places)
         VALUES ('EUR', 'Euro', 'EUR', 2) ON CONFLICT DO NOTHING`,
      );
      await dataSource.query(
        `INSERT INTO user_preferences (user_id, default_currency) VALUES ($1, 'EUR')
         ON CONFLICT (user_id) DO UPDATE SET default_currency = 'EUR'`,
        [userId],
      );
      const currency = new ReportCurrencyService(dataSource, {
        getRateIndex: async () => new Map(),
      } as never);
      const result = await asUser(() =>
        new SpendingReportsService(dataSource, currency).getSpendingByCategory(
          userId,
          "2026-01-01",
          "2026-12-31",
        ),
      );
      // Not a confident zero: the total is withheld and the pair is named.
      expect(result.totalSpending).toBeNull();
      expect(result.missingCurrencies).toEqual(["USD"]);
    });
  });

  it("6.7: a VOID row posts nothing, and posts again when it is restored", async () => {
    const row = await buy({ status: TransactionStatus.VOID });
    expect(await postings()).toEqual([]);

    await asUser(() =>
      service.update(userId, row.id, {
        status: TransactionStatus.UNRECONCILED,
      }),
    );
    expect(await postings()).toHaveLength(3);
  });

  it("keeps a reinvestment's postings in the security's currency, on its own account", async () => {
    await dataSource.manager.update(Account, cashId, { currencyCode: "CAD" });
    await dataSource.manager.update(Account, brokerageId, {
      currencyCode: "CAD",
    });
    await asUser(() =>
      service.create(userId, {
        accountId: brokerageId,
        action: InvestmentAction.REINVEST,
        transactionDate: "2026-03-15",
        securityId,
        quantity: 0.85,
        price: 50,
        charges: [{ kind: TAX, amount: 7.5, categoryId: taxCategoryId }],
        incomeCategoryId,
      }),
    );
    // The write asked for the day's rate, and the stub, not a live provider,
    // answered it.
    expect(fxProviders.dailySeries).toHaveBeenCalledWith(
      "USD",
      "CAD",
      expect.any(String),
      expect.any(String),
    );

    const rows = await postings();
    // 6.4: income 0.85 x 50.00 + 7.50 = 50.00; the tax is inside the basis.
    expect(
      rows.map((row) => [
        row.posting_kind,
        row.amount,
        row.currency_code,
        row.basis_charge,
        row.account_id,
      ]),
    ).toEqual([
      ["INCOME", 50, "USD", false, brokerageId],
      ["TAX", -7.5, "USD", true, brokerageId],
    ]);
    for (const row of rows) expect(row.original_currency_code).toBeNull();
  });

  describe("spec 11.4: an Income category on a distribution's cash row", () => {
    const moveAll = () =>
      dataSource.query(
        "SELECT move_investment_cash_row_income_categories(NULL)",
      );

    it("moves an Income category to the investment row and clears the cash row", async () => {
      const paid = await dividend({ charges: [], incomeCategoryId: null });
      const bought = await buy({ charges: [] });
      const expenseId = (
        await createTestCategory(dataSource, userId, {
          name: "Misc",
          categoryType: "expense",
        })
      ).id;
      const [paidRow] = await dataSource.query(
        `SELECT transaction_id FROM investment_transactions WHERE id = $1`,
        [paid.id],
      );
      const [boughtRow] = await dataSource.query(
        `SELECT transaction_id FROM investment_transactions WHERE id = $1`,
        [bought.id],
      );
      // As the Money and KMyMoney writers stored them.
      await dataSource.query(
        `UPDATE transactions SET category_id = $1 WHERE id = $2`,
        [incomeCategoryId, paidRow.transaction_id],
      );
      await dataSource.query(
        `UPDATE transactions SET category_id = $1 WHERE id = $2`,
        [expenseId, boughtRow.transaction_id],
      );

      await moveAll();
      await moveAll();

      const moved = await dataSource.query(
        `SELECT it.income_category_id, t.category_id
           FROM investment_transactions it
           JOIN transactions t ON t.id = it.transaction_id
          WHERE it.id = $1`,
        [paid.id],
      );
      expect(moved).toEqual([
        { income_category_id: incomeCategoryId, category_id: null },
      ]);
      // A trade's cash row is left as stored: inert, excluded by linkage.
      const left = await dataSource.query(
        `SELECT it.income_category_id, t.category_id
           FROM investment_transactions it
           JOIN transactions t ON t.id = it.transaction_id
          WHERE it.id = $1`,
        [bought.id],
      );
      expect(left).toEqual([
        { income_category_id: null, category_id: expenseId },
      ]);
      // The distribution now posts its gross under the category it had.
      expect(
        (await postings()).map((row) => [row.posting_kind, row.amount]),
      ).toEqual([["INCOME", 10]]);
    });

    it("keeps an income category the row already holds", async () => {
      const paid = await dividend({ charges: [] });
      const otherIncome = (
        await createTestCategory(dataSource, userId, {
          name: "Other income",
          categoryType: "income",
        })
      ).id;
      const [paidRow] = await dataSource.query(
        `SELECT transaction_id FROM investment_transactions WHERE id = $1`,
        [paid.id],
      );
      await dataSource.query(
        `UPDATE transactions SET category_id = $1 WHERE id = $2`,
        [otherIncome, paidRow.transaction_id],
      );

      await moveAll();

      const [row] = await dataSource.query(
        `SELECT it.income_category_id, t.category_id
           FROM investment_transactions it
           JOIN transactions t ON t.id = it.transaction_id
          WHERE it.id = $1`,
        [paid.id],
      );
      expect(row).toEqual({
        income_category_id: incomeCategoryId,
        category_id: otherIncome,
      });
    });
  });

  /**
   * Spec section 15, "Nothing twice": one fixture of trades and a
   * distribution answers the same category totals from every consumer of
   * spec 9.4, and a category an import left on a linked cash row counts in
   * none (spec 11.4, INV-REPORT-001).
   *
   * Brokerage fees: an ordinary 100.00 from chequing, the BUY's 4.95 and 0.35
   * and the SELL's 4.95 = 110.25, of which 10.25 is a trading charge.
   * Withholding tax: the BUY's 15.00 and the dividend's 1.50 and 0.94 =
   * 17.44, of which 15.00 is a trading charge; the dividend's uncategorized
   * 0.06 is in no category. Dividends: the gross, 10.00. The BUY's cash row
   * holds the fee category, as a Money import left it, and counts nowhere.
   */
  describe("nothing twice: every category consumer answers the same figures", () => {
    const START = "2026-01-01";
    const END = "2026-03-31";
    let chequingId: string;

    beforeEach(async () => {
      chequingId = (
        await createTestAccount(dataSource, userId, {
          name: "Chequing",
          openingBalance: 1000,
          currentBalance: 1000,
        })
      ).id;
      await dataSource.manager.save(
        dataSource.manager.create(Transaction, {
          userId,
          accountId: chequingId,
          transactionDate: "2026-01-10",
          amount: -100,
          currencyCode: "USD",
          categoryId: feeCategoryId,
          payeeName: "Bank",
          status: TransactionStatus.UNRECONCILED,
          isSplit: false,
          isTransfer: false,
        } as Partial<Transaction>),
      );
      const bought = await buy();
      await asUser(() =>
        service.create(userId, {
          accountId: brokerageId,
          action: InvestmentAction.SELL,
          transactionDate: "2026-01-20",
          securityId,
          quantity: 10,
          price: 520,
          charges: [{ kind: FEE, amount: 4.95, categoryId: feeCategoryId }],
        }),
      );
      await dividend();
      // An uncategorized distribution, and the dividend's uncategorized 0.06
      // above: neither changes any category figure below (spec section 12).
      await dividend({
        transactionDate: "2026-02-20",
        price: 40,
        charges: [{ kind: TAX, amount: 6 }],
        incomeCategoryId: null,
      });
      const [boughtRow] = await dataSource.query(
        `SELECT transaction_id FROM investment_transactions WHERE id = $1`,
        [bought.id],
      );
      await dataSource.query(
        `UPDATE transactions SET category_id = $1 WHERE id = $2`,
        [feeCategoryId, boughtRow.transaction_id],
      );
    });

    const currency = () =>
      new ReportCurrencyService(dataSource, {
        getRateIndex: async () => new Map(),
      } as never);

    it("Spending by Category, with the trading charges inside it", async () => {
      const result = await asUser(() =>
        new SpendingReportsService(
          dataSource,
          currency(),
        ).getSpendingByCategory(userId, START, END),
      );
      expect(
        result.data.map((row) => [
          row.categoryId,
          row.total,
          row.tradingCharges,
        ]),
      ).toEqual([
        [feeCategoryId, 110.25, 10.25],
        [taxCategoryId, 17.44, 15],
      ]);
      expect(result.totalSpending).toBe(127.69);
      // 6.1 and 6.2: the four trading lines, also inside the realized gain.
      expect(result.tradingCharges).toBe(25.25);
    });

    it("Income by Source and Income vs Expenses", async () => {
      const income = new IncomeReportsService(dataSource, currency());
      const bySource = await asUser(() =>
        income.getIncomeBySource(userId, START, END),
      );
      expect(bySource.data.map((row) => [row.categoryId, row.total])).toEqual([
        [incomeCategoryId, 10],
      ]);
      const versus = await asUser(() =>
        income.getIncomeVsExpenses(userId, START, END),
      );
      expect(versus.totals).toMatchObject({ income: 10, expenses: 127.69 });
    });

    it("the Monthly Category Breakdown and the tax summary", async () => {
      const breakdown = await asUser(() =>
        new MonthlyCategoryBreakdownService(
          dataSource,
          currency(),
        ).getMonthlyCategoryBreakdown(userId, START, END),
      );
      expect(breakdown.summary.income.total).toBe(10);
      expect(breakdown.summary.expenses.total).toBe(127.69);

      await dataSource.query(
        `UPDATE categories SET tax_include = true,
           tax_treatment = CASE id WHEN $1::uuid THEN 'TAXABLE_INCOME'
                                   WHEN $2::uuid THEN 'DEDUCTIBLE'
                                   ELSE 'TAX_PAID' END
         WHERE id IN ($1, $2, $3)`,
        [incomeCategoryId, feeCategoryId, taxCategoryId],
      );
      const tax = await asUser(() =>
        new TaxRecurringReportsService(dataSource, currency()).getTaxSummary(
          userId,
          2026,
        ),
      );
      expect(tax.totals).toMatchObject({
        taxableIncome: { headline: 10, known: 10 },
        deductible: { headline: 110.25, known: 110.25 },
        taxPaid: { headline: 17.44, known: 17.44 },
      });
    });

    it("a budget's actuals", async () => {
      const budget = await dataSource.manager.save(
        dataSource.manager.create(Budget, {
          userId,
          name: "Q1",
          budgetType: BudgetType.MONTHLY,
          periodStart: START,
          currencyCode: "USD",
          config: {},
        } as Partial<Budget>),
      );
      const line = (categoryId: string, isIncome = false) =>
        dataSource.manager.save(
          dataSource.manager.create(BudgetCategory, {
            budgetId: budget.id,
            categoryId,
            isIncome,
            isTransfer: false,
            amount: 100,
          } as Partial<BudgetCategory>),
        );
      const lines = [
        await line(feeCategoryId),
        await line(taxCategoryId),
        await line(incomeCategoryId, true),
      ];
      const spending = await asUser(() =>
        withScopedDb(dataSource, (m) =>
          queryCategorySpending(
            m.getRepository(Transaction),
            m.getRepository(TransactionSplit),
            userId,
            lines,
            START,
            END,
          ),
        ),
      );
      expect(Object.fromEntries(spending.spendingMap)).toEqual({
        [feeCategoryId]: -110.25,
        [taxCategoryId]: -17.44,
        [incomeCategoryId]: 10,
      });
      // Of it, the trading charges also inside the gains (spec 10).
      expect(Object.fromEntries(spending.tradingChargesMap ?? [])).toEqual({
        [feeCategoryId]: 10.25,
        [taxCategoryId]: 15,
      });

      // An excluded account leaves its postings out as it leaves its rows.
      await dataSource.manager.update(Budget, budget.id, {
        config: { excludedAccountIds: [cashId] },
      });
      const excluded = await asUser(() =>
        withScopedDb(dataSource, (m) =>
          queryCategorySpending(
            m.getRepository(Transaction),
            m.getRepository(TransactionSplit),
            userId,
            lines,
            START,
            END,
          ),
        ),
      );
      expect(Object.fromEntries(excluded.spendingMap)).toEqual({
        [feeCategoryId]: -100,
      });
    });

    it("the category page", async () => {
      const detail = await asUser(() =>
        new CategoryDetailService(
          dataSource,
          module.get(CategoriesService),
        ).getDetail(userId, feeCategoryId),
      );
      // The ordinary row, the BUY and the SELL.
      expect(detail.stats.transactionCount).toBe(3);
      expect(
        Object.fromEntries(
          detail.accounts.map((row) => [row.accountId, row.total]),
        ),
      ).toEqual({ [chequingId]: -100, [cashId]: -10.25 });
      expect(detail.largestTransaction).toMatchObject({ amount: -100 });
    });

    it("grouped totals and the assistant's breakdown", async () => {
      const analytics = new TransactionAnalyticsService(dataSource, {
        ensureRatesForDate: async () => 0,
      } as never);
      const grouped = await asUser(() =>
        analytics.getGroupedTotals(userId, {
          groupBy: "category",
          startDate: START,
          endDate: END,
        }),
      );
      expect(
        Object.fromEntries(grouped.map((row) => [row.id, row.total])),
      ).toMatchObject({
        [feeCategoryId]: -110.25,
        [taxCategoryId]: -17.44,
        [incomeCategoryId]: 10,
      });
      // The SELL's proceeds and the deposits are no category's figure.
      expect(grouped.find((row) => row.id === null)).toBeUndefined();

      const breakdown = await asUser(() =>
        analytics.getLlmQueryTransactions(userId, {
          startDate: START,
          endDate: END,
          groupBy: "category",
          direction: "expenses",
        }),
      );
      expect(
        Object.fromEntries(
          ((breakdown.breakdown ?? []) as Record<string, unknown>[]).map(
            (row: Record<string, unknown>) => [row.categoryId, row.total],
          ),
        ),
      ).toEqual({ [feeCategoryId]: 110.25, [taxCategoryId]: 17.44 });
    });

    it("a custom report by category", async () => {
      const report = await dataSource.manager.save(
        dataSource.manager.create(CustomReport, {
          userId,
          name: "By category",
          viewType: ReportViewType.TABLE,
          timeframeType: TimeframeType.CUSTOM,
          groupBy: GroupByType.CATEGORY,
          filters: {},
          config: {
            metric: MetricType.TOTAL_AMOUNT,
            includeTransfers: false,
            direction: DirectionFilter.BOTH,
            customStartDate: START,
            customEndDate: END,
          },
        } as Partial<CustomReport>),
      );
      const result = await asUser(() =>
        new ReportsService(dataSource, {} as never, {} as never, currency(), {
          getRealizedGains: async () => [],
        } as never).execute(userId, report.id),
      );
      expect(
        Object.fromEntries(result.data.map((row) => [row.id, row.value])),
      ).toEqual({
        [feeCategoryId]: -110.25,
        [taxCategoryId]: -17.44,
        [incomeCategoryId]: 10,
      });
    });

    it("the category page's totals and history, as a category figure", async () => {
      const analytics = new TransactionAnalyticsService(dataSource, {
        ensureRatesForDate: async () => 0,
      } as never);
      const summary = await asUser(() =>
        analytics.getSummary(
          userId,
          undefined,
          START,
          END,
          [feeCategoryId],
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          { inReportingCurrency: true, withInvestmentPostings: true },
        ),
      );
      // The ordinary row, the BUY and the SELL: the imported category on the
      // BUY's cash row counts nowhere.
      expect(summary).toMatchObject({
        totalExpenses: 110.25,
        totalIncome: 0,
        transactionCount: 3,
      });
      const months = await asUser(() =>
        analytics.getMonthlyTotals(
          userId,
          undefined,
          undefined,
          undefined,
          [incomeCategoryId],
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          { withInvestmentPostings: true },
        ),
      );
      expect(months).toEqual([
        expect.objectContaining({ month: "2026-02", total: 10, count: 1 }),
      ]);
    });

    it("the Monthly Spending Trend and the anomaly report's category months", async () => {
      const trend = await asUser(() =>
        new SpendingReportsService(
          dataSource,
          currency(),
        ).getMonthlySpendingTrend(userId, START, END),
      );
      expect(
        Object.fromEntries(
          trend.data.map((month) => [month.month, month.totalSpending]),
        ),
      ).toEqual({ "2026-01": 125.25, "2026-02": 2.44 });

      // Ten ordinary rows of another category clear the report's minimum, so
      // the category analysis runs; the postings reach it, the rows a
      // transaction is judged by never include one.
      const other = (
        await createTestCategory(dataSource, userId, {
          name: "Groceries",
          categoryType: "expense",
        })
      ).id;
      for (let day = 1; day <= 10; day += 1) {
        await dataSource.manager.save(
          dataSource.manager.create(Transaction, {
            userId,
            accountId: chequingId,
            transactionDate: `2026-03-${String(day).padStart(2, "0")}`,
            amount: -20,
            currencyCode: "USD",
            categoryId: other,
            payeeName: "Market",
            status: TransactionStatus.UNRECONCILED,
            isSplit: false,
            isTransfer: false,
          } as Partial<Transaction>),
        );
      }
      const anomalies = new AnomalyReportsService(dataSource, currency());
      const spikes = jest.spyOn(
        anomalies as unknown as {
          detectCategorySpikes: (rows: unknown[]) => void;
        },
        "detectCategorySpikes",
      );
      await asUser(() => anomalies.getSpendingAnomalies(userId, 2, 24));
      const rows = spikes.mock.calls[0][0] as {
        category_id: string;
        // Each row's conversion held as its amount and rate (INV-REPORT-005).
        converted: FxConversion;
        is_posting: boolean;
      }[];
      const byCategory = (posting: boolean) => {
        const totals: Record<string, number> = {};
        for (const row of rows.filter((r) => r.is_posting === posting)) {
          totals[row.category_id] =
            Math.round(
              ((totals[row.category_id] ?? 0) + row.converted.value) * 100,
            ) / 100;
        }
        return totals;
      };
      expect(byCategory(true)).toEqual({
        [feeCategoryId]: 10.25,
        [taxCategoryId]: 17.44,
      });
    });

    it("the other unioned readers run against the database and count the postings", async () => {
      const comparison = new ComparisonReportsService(dataSource, currency());
      const years = await asUser(() =>
        comparison.getYearOverYear(userId, { startYear: 2026, endYear: 2026 }),
      );
      expect(years.data[0].totals).toMatchObject({
        income: 10,
        expenses: 127.69,
      });
      const days = await asUser(() =>
        comparison.getWeekendVsWeekday(userId, START, END),
      );
      expect(
        (days.summary.weekendTotal ?? 0) + (days.summary.weekdayTotal ?? 0),
      ).toBeCloseTo(127.69, 4);

      await asUser(() =>
        new AnomalyReportsService(dataSource, currency()).getSpendingAnomalies(
          userId,
          2,
          24,
        ),
      );
      const sankey = await asUser(() =>
        new CashFlowSankeyService(dataSource, currency()).getCashFlowSankey(
          userId,
          START,
          END,
          // The default scope holds no investment sleeve, for its own ledger
          // rows as for the postings on it.
          { accountIds: [cashId, chequingId] },
        ),
      );
      expect(sankey.totals.income).toBe(10);
      const tagged = await asUser(() =>
        new IncomeReportsService(dataSource, currency()).getIncomeVsExpenses(
          userId,
          START,
          END,
          { tagKey: "who" },
        ),
      );
      expect(tagged.totals).toMatchObject({ income: 10, expenses: 127.69 });

      const generator = new BudgetGeneratorService(dataSource) as unknown as {
        getSpendingByCategory(
          userId: string,
          start: string,
          end: string,
          months: number,
          isIncome: boolean,
        ): Promise<{ categoryId: string; monthlyTotals?: unknown }[]>;
      };
      const expenses = await asUser(() =>
        generator.getSpendingByCategory(userId, START, END, 3, false),
      );
      expect(expenses.map((row) => row.categoryId).sort()).toEqual(
        [feeCategoryId, taxCategoryId].sort(),
      );

      const insights = new InsightsAggregatorService(
        dataSource,
        new TransactionAnalyticsService(dataSource, {
          ensureRatesForDate: async () => 0,
        } as never),
      ) as unknown as {
        getSpending(
          userId: string,
          start: string,
          end: string,
          currency: string,
          currentMonth: string,
          previousMonth: string,
        ): Promise<{
          categorySpending: {
            categoryId: string | null;
            transactionCount: number;
          }[];
        }>;
      };
      const spending = await asUser(() =>
        insights.getSpending(userId, START, END, "USD", "2026-03", "2026-02"),
      );
      expect(
        Object.fromEntries(
          spending.categorySpending.map((row) => [
            row.categoryId,
            row.transactionCount,
          ]),
        ),
      ).toEqual({ [feeCategoryId]: 3, [taxCategoryId]: 2 });
    });
  });
});
