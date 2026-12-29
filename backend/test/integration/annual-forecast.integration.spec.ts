import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import {
  Budget,
  BudgetStrategy,
  BudgetType,
} from "@/budgets/entities/budget.entity";
import {
  BudgetCategory,
  RolloverType,
} from "@/budgets/entities/budget-category.entity";
import { AnnualForecastService } from "@/built-in-reports/annual-forecast.service";
import { BuiltInReportsModule } from "@/built-in-reports/built-in-reports.module";
import type { ForecastRow } from "@/built-in-reports/dto";
import * as dateUtils from "@/common/date-utils";
import { withUserContext } from "@/common/db/with-context";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { InvestmentChargeKind } from "@/securities/entities/investment-transaction-charge.entity";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { SecuritiesService } from "@/securities/securities.service";
import { settlePendingPriceWrites } from "@/securities/security-price.service";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { TransactionsModule } from "@/transactions/transactions.module";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

jest.mock("@/common/date-utils", () => {
  const actual = jest.requireActual("@/common/date-utils");
  return { ...actual, todayYMD: jest.fn(actual.todayYMD) };
});

/**
 * The Rolling Annual Forecast on real PostgreSQL (issue #3396): the example of
 * `docs/specs/rolling-annual-forecast.md` section 4, its trades through the
 * real writer and replay, read on May 10. A category no line claims is read
 * through the budget's own actuals query, a transfer is in no result, and the
 * categorized fee of a sale counts once.
 */
describe("the Rolling Annual Forecast (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let forecasts: AnnualForecastService;
  let userId: string;
  let chequingId: string;
  let savingsId: string;
  let brokerageId: string;
  let cashId: string;
  let budget: Budget;
  const category: Record<string, string> = {};

  const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  /** The forecast as the reader of May 10 sees it. */
  const forecast = async () => {
    const today = dateUtils.todayYMD as jest.Mock;
    today.mockReturnValue("2026-05-10");
    try {
      return await asUser(() =>
        forecasts.getAnnualForecast(userId, {
          budgetId: budget.id,
          year: 2026,
          includeRealizedGains: true,
        }),
      );
    } finally {
      today.mockImplementation(
        jest.requireActual("@/common/date-utils").todayYMD,
      );
    }
  };

  const post = (
    transactionDate: string,
    amount: number,
    over: Partial<Transaction> = {},
  ) =>
    dataSource.manager.save(
      dataSource.manager.create(Transaction, {
        userId,
        accountId: chequingId,
        transactionDate,
        amount,
        currencyCode: "USD",
        exchangeRate: 1,
        status: TransactionStatus.CLEARED,
        ...over,
      } as Partial<Transaction>),
    );

  const line = (over: Partial<BudgetCategory>) =>
    dataSource.manager.save(
      dataSource.manager.create(BudgetCategory, {
        budgetId: budget.id,
        isIncome: false,
        isTransfer: false,
        rolloverType: RolloverType.NONE,
        ...over,
      } as Partial<BudgetCategory>),
    );

  const flat = (rows: ForecastRow[]): ForecastRow[] =>
    rows.flatMap((row) => [row, ...flat(row.children)]);
  const totalOf = (rows: ForecastRow[], name: string) =>
    flat(rows).find((row) => row.name === name)?.total.value;

  beforeAll(async () => {
    module = await createIntegrationModule([
      TransactionsModule,
      BuiltInReportsModule,
    ]);
    dataSource = module.get(DataSource);
    forecasts = module.get(AnnualForecastService);
  });

  afterAll(async () => {
    await settlePendingPriceWrites();
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "action_history",
      "holdings",
      "investment_transaction_charges",
      "investment_transactions",
      "securities",
      "transaction_splits",
      "transactions",
      "budget_category_months",
      "budget_period_categories",
      "budget_periods",
      "budget_categories",
      "budgets",
      "accounts",
      "categories",
      "payees",
      "monthly_account_balances",
      "user_preferences",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    await dataSource.query(
      `INSERT INTO user_preferences (user_id, default_currency) VALUES ($1, 'USD')
       ON CONFLICT (user_id) DO UPDATE SET default_currency = 'USD'`,
      [userId],
    );
    const account = async (name: string) =>
      (await createTestAccount(dataSource, userId, { name })).id;
    chequingId = await account("Chequing");
    savingsId = await account("Savings");
    cashId = await account("Brokerage Cash");
    brokerageId = await account("Brokerage");
    await dataSource.manager.update(Account, cashId, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
    });
    await dataSource.manager.update(Account, brokerageId, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: cashId,
    });
    for (const [name, categoryType, parent] of [
      ["Pension", "income"],
      ["Gifts", "income"],
      ["Housing", "expense"],
      ["Rent", "expense", "Housing"],
      ["Repairs", "expense", "Housing"],
      ["Bank Fees", "expense"],
      ["Unused", "expense"],
    ] as const) {
      category[name] = (
        await createTestCategory(dataSource, userId, {
          name,
          categoryType,
          ...(parent ? { parentId: category[parent] } : {}),
        })
      ).id;
    }

    budget = await dataSource.manager.save(
      dataSource.manager.create(Budget, {
        userId,
        name: "Household",
        budgetType: BudgetType.MONTHLY,
        strategy: BudgetStrategy.FIXED,
        periodStart: "2026-01-01",
        currencyCode: "USD",
        config: {},
      } as Partial<Budget>),
    );
    await line({ categoryId: category.Pension, amount: 4500, isIncome: true });
    await line({ categoryId: category.Rent, amount: 1000 });
    await line({
      isTransfer: true,
      transferAccountId: savingsId,
      amount: 500,
    });

    for (const [month, pension] of [
      ["01", 4400],
      ["02", 4500],
      ["03", 4500],
      ["04", 4500],
      // The current month: in the ledger, and never in the forecast.
      ["05", 9999],
    ] as const) {
      await post(`2026-${month}-01`, pension, { categoryId: category.Pension });
      await post(`2026-${month}-02`, -1000, { categoryId: category.Rent });
    }
    await post("2026-03-20", -300, { categoryId: category.Repairs });
    const out = await post("2026-02-10", -450, { isTransfer: true });
    const into = await post("2026-02-10", 450, {
      accountId: savingsId,
      isTransfer: true,
      linkedTransactionId: out.id,
    });
    await dataSource.manager.update(Transaction, out.id, {
      linkedTransactionId: into.id,
    });

    const trades = module.get(InvestmentTransactionsService);
    const securityId = (
      await asUser(() =>
        module.get(SecuritiesService).create(userId, {
          symbol: "GEV",
          name: "GE Vernova",
          securityType: "STOCK" as never,
          currencyCode: "USD",
        } as never),
      )
    ).id;
    const trade = (
      action: InvestmentAction,
      transactionDate: string,
      quantity: number,
      price: number,
      fee?: number,
    ) =>
      asUser(() =>
        trades.create(userId, {
          accountId: brokerageId,
          action,
          transactionDate,
          securityId,
          quantity,
          price,
          ...(fee
            ? {
                charges: [
                  {
                    kind: InvestmentChargeKind.FEE,
                    amount: fee,
                    categoryId: category["Bank Fees"],
                  },
                ],
              }
            : {}),
        }),
      );
    await trade(InvestmentAction.BUY, "2025-12-01", 20, 100);
    // 1,510 less the fee of 10 over a basis of 1,000: a gain of 500.
    await trade(InvestmentAction.SELL, "2026-04-03", 10, 151, 10);
    await trade(InvestmentAction.SELL, "2026-05-05", 10, 80);
  });

  it("states the specification's example", async () => {
    const report = await forecast();

    expect(report.actualThrough).toBe("2026-04");
    expect(totalOf(report.income.rows, "Pension")).toBe(53900);
    expect(totalOf(report.expenses.rows, "Rent")).toBe(-12000);
    expect(totalOf(report.expenses.rows, "Repairs")).toBe(-300);
    expect(totalOf(report.expenses.rows, "Bank Fees")).toBe(-10);
    expect(totalOf(report.expenses.rows, "Unused")).toBeUndefined();
    expect(report.operatingResult).toMatchObject({
      total: { value: 41590 },
      budget: { value: 42000 },
      difference: -410,
    });
    expect(report.realized).toMatchObject({
      gains: { total: { value: 500 } },
      losses: { total: { value: -200 } },
      tradingCharges: { total: { value: 10 } },
      totalResult: { total: { value: 41900 } },
    });
    // The transfer to savings: 450 moved in February, 500 planned from May.
    expect(report.transfers!.total.value).toBe(-(450 + 8 * 500));
  });

  it("counts the sales of an account the budget excludes, and no fee it does not hold", async () => {
    await dataSource.manager.update(Budget, budget.id, {
      config: { excludedAccountIds: [brokerageId, cashId] } as never,
    });
    const report = await forecast();
    expect(report.realized).toMatchObject({
      gains: { total: { value: 500 } },
      losses: { total: { value: -200 } },
      tradingCharges: null,
      totalResult: { total: { value: 41900 } },
    });
    expect(totalOf(report.expenses.rows, "Bank Fees")).toBeUndefined();
  });

  it("lists uncategorized money on the side it moved, a split line included", async () => {
    await post("2026-02-11", 25);
    const split = await post("2026-02-12", -100, { isSplit: true });
    await dataSource.query(
      `INSERT INTO transaction_splits (transaction_id, category_id, amount)
       VALUES ($1, $2, -60), ($1, NULL, -40)`,
      [split.id, category.Repairs],
    );
    const report = await forecast();
    const uncategorized = (rows: ForecastRow[]) =>
      rows.find((row) => row.kind === "uncategorized")?.total.value;
    expect(uncategorized(report.income.rows)).toBe(25);
    expect(uncategorized(report.expenses.rows)).toBe(-40);
    expect(totalOf(report.expenses.rows, "Repairs")).toBe(-360);
  });

  describe("a transfer with an Income or Expense category no line claims", () => {
    let mortgageId: string;

    /** Money leaves (or enters) Chequing, its category on both legs as the writer stores it. */
    const move = async (
      date: string,
      amount: number,
      categoryId: string,
      accountId = mortgageId,
    ) => {
      const own = await post(date, amount, { isTransfer: true, categoryId });
      const other = await post(date, -amount, {
        accountId,
        isTransfer: true,
        categoryId,
        linkedTransactionId: own.id,
      });
      await dataSource.manager.update(Transaction, own.id, {
        linkedTransactionId: other.id,
      });
    };

    beforeEach(async () => {
      mortgageId = (
        await createTestAccount(dataSource, userId, { name: "Mortgage" })
      ).id;
      await move("2026-01-15", -1500, category.Repairs);
      const split = await post("2026-02-15", -700, { isSplit: true });
      await dataSource.query(
        `INSERT INTO transaction_splits (transaction_id, kind, category_id, amount, transfer_account_id)
         VALUES ($1, 'transfer', $2, -600, $3), ($1, 'category', $2, -100, NULL)`,
        [split.id, category.Repairs, mortgageId],
      );
    });

    const exclude = (config: Record<string, unknown> = {}) =>
      dataSource.manager.update(Budget, budget.id, {
        config: { excludedAccountIds: [mortgageId], ...config } as never,
      });

    it("stays on the transfer line that counts it, and out of the result", async () => {
      await exclude();
      await line({
        isTransfer: true,
        transferAccountId: mortgageId,
        amount: 0,
      });
      const report = await forecast();
      // 300 of the example, and the split's 100 that is no transfer.
      expect(totalOf(report.expenses.rows, "Repairs")).toBe(-400);
      expect(report.operatingResult.total.value).toBe(41490);
      expect(report.transfers!.total.value).toBe(-(450 + 8 * 500 + 2100));
    });

    it("leaves neither leg behind when both accounts are the budget's", async () => {
      await exclude();
      // Savings is in the budget and has the example's transfer line.
      await move("2026-03-15", -500, category.Repairs, savingsId);
      const report = await forecast();
      expect(totalOf(report.expenses.rows, "Repairs")).toBe(-2500);
      expect(report.transfers!.total.value).toBe(-(450 + 500 + 8 * 500));
    });

    it("is spending when no transfer line counts it", async () => {
      await exclude();
      const report = await forecast();
      expect(totalOf(report.expenses.rows, "Repairs")).toBe(-2500);
    });

    it("gives a month's transfers with an outside account to one row, by the month's net", async () => {
      // January nets 1,250 out: spending. March nets 300 in: a transfer in.
      await move("2026-01-20", 250, category.Repairs);
      await move("2026-03-15", 500, category.Repairs);
      await move("2026-03-16", -200, category.Repairs);
      await exclude({ transfersInAsIncome: true });
      const report = await forecast();
      const repairs = flat(report.expenses.rows).find(
        (row) => row.name === "Repairs",
      )!;
      expect(repairs.months.slice(0, 4).map((cell) => cell.value)).toEqual([
        -1250, -700, -300, 0,
      ]);
      const outside = report.transfers!.rows.find(
        (row) => row.kind === "outsideTransferIncome",
      )!;
      expect(outside.months.slice(0, 4).map((cell) => cell.value)).toEqual([
        0, 0, 300, 0,
      ]);
    });

    it("keeps neither leg of a transfer between two accounts with income lines", async () => {
      await exclude();
      const reserveId = (
        await createTestAccount(dataSource, userId, { name: "Reserve" })
      ).id;
      const holidayId = (
        await createTestAccount(dataSource, userId, { name: "Holiday" })
      ).id;
      for (const transferAccountId of [reserveId, holidayId]) {
        await line({
          isTransfer: true,
          isIncome: true,
          transferAccountId,
          amount: 0,
        });
      }
      const out = await post("2026-03-15", -500, {
        accountId: reserveId,
        isTransfer: true,
        categoryId: category.Repairs,
      });
      const into = await post("2026-03-15", 500, {
        accountId: holidayId,
        isTransfer: true,
        categoryId: category.Repairs,
        linkedTransactionId: out.id,
      });
      await dataSource.manager.update(Transaction, out.id, {
        linkedTransactionId: into.id,
      });
      const report = await forecast();
      expect(totalOf(report.expenses.rows, "Repairs")).toBe(-2500);
    });

    it("keeps money from an account no line reads: another person's, or a void leg", async () => {
      await exclude();
      const other = (await createTestUserDirect(dataSource)).id;
      const theirs = (
        await createTestAccount(dataSource, other, { name: "Theirs" })
      ).id;
      for (const [date, over] of [
        ["2026-03-10", { userId: other, accountId: theirs }],
        ["2026-03-11", { status: TransactionStatus.VOID }],
      ] as const) {
        const out = await post(date, -500, { isTransfer: true, ...over });
        const into = await post(date, 500, {
          accountId: savingsId,
          isTransfer: true,
          categoryId: category.Gifts,
          linkedTransactionId: out.id,
        });
        await dataSource.manager.update(Transaction, out.id, {
          linkedTransactionId: into.id,
        });
      }
      const report = await forecast();
      expect(totalOf(report.income.rows, "Gifts")).toBe(1000);
    });
  });
});
