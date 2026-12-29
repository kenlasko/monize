import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { CategoriesModule } from "@/categories/categories.module";
import { withScopedDb } from "@/common/db/scoped-db";
import { withUserContext } from "@/common/db/with-context";
import { Budget, BudgetType } from "@/budgets/entities/budget.entity";
import { BudgetCategory } from "@/budgets/entities/budget-category.entity";
import {
  queryCategorySpending,
  resolveCategorySpent,
} from "@/budgets/budget-spending.util";
import {
  FLOAT_SPENDING_KEY,
  UNCATEGORIZED_FLOAT_KEY,
} from "@/budgets/budget-float-spending.util";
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
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { TransactionsService } from "@/transactions/transactions.service";
import { TransactionBulkUpdateService } from "@/transactions/transaction-bulk-update.service";
import { sumMoney } from "@/common/round.util";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/**
 * The budget float line against PostgreSQL (`docs/specs/budget-float-line.md`;
 * VER-001: what the database decides is proved on the database).
 *
 * INV-BUDGET-005: the float counts what no line of the budget counts, so the
 * lines' actuals and the float's are disjoint and nothing in scope is
 * dropped. Every row of the spec's section 3 truth table is written to the
 * ledger, and read through `queryCategorySpending`, the one actuals read.
 *
 * INV-BUDGET-006: one float per budget, with no category, account or income,
 * held by the schema's own index and CHECK.
 */
describe("the budget float line (integration)", () => {
  jest.setTimeout(90000);

  let module: TestingModule;
  let dataSource: DataSource;
  let investments: InvestmentTransactionsService;
  let userId: string;
  let chequingId: string;
  let cardId: string;
  let hisaId: string;
  let brokerageId: string;
  let securityId: string;
  const cat: Record<string, string> = {};
  let budget: Budget;

  const START = "2026-01-01";
  const END = "2026-01-31";
  const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  beforeAll(async () => {
    module = await createIntegrationModule([
      SecuritiesModule,
      CategoriesModule,
    ]);
    dataSource = module.get(DataSource);
    investments = module.get(InvestmentTransactionsService);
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
      "budget_period_categories",
      "budget_periods",
      "budget_categories",
      "budgets",
      "accounts",
      "categories",
      "payees",
      "monthly_account_balances",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;

    chequingId = (
      await createTestAccount(dataSource, userId, { name: "Chequing" })
    ).id;
    cardId = (
      await createTestAccount(dataSource, userId, { name: "Credit card" })
    ).id;
    hisaId = (await createTestAccount(dataSource, userId, { name: "HISA" })).id;
    const cash = await createTestAccount(dataSource, userId, {
      name: "Brokerage Cash",
      openingBalance: 100000,
      currentBalance: 100000,
    });
    await dataSource.manager.update(Account, cash.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
    });
    const brokerage = await createTestAccount(dataSource, userId, {
      name: "Brokerage",
      openingBalance: 0,
      currentBalance: 0,
    });
    await dataSource.manager.update(Account, brokerage.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: cash.id,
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

    const category = async (
      name: string,
      parent?: string,
      categoryType: "expense" | "income" | "transfer" = "expense",
    ) => {
      cat[name] = (
        await createTestCategory(dataSource, userId, {
          name,
          categoryType,
          ...(parent ? { parentId: cat[parent] } : {}),
        })
      ).id;
    };
    await category("Groceries");
    await category("Restaurants");
    await category("Brokerage fees");
    await category("Car payment");
    await category("Auto");
    await category("Parking", "Auto");
    await category("Salary", undefined, "income");
    await category("Gifts received", undefined, "income");
    await category("Savings", undefined, "transfer");

    budget = await dataSource.manager.save(
      dataSource.manager.create(Budget, {
        userId,
        name: "January",
        budgetType: BudgetType.MONTHLY,
        periodStart: START,
        currencyCode: "USD",
        config: { excludedAccountIds: [hisaId] },
      } as Partial<Budget>),
    );
  });

  const line = (overrides: Partial<BudgetCategory>) =>
    dataSource.manager.save(
      dataSource.manager.create(BudgetCategory, {
        budgetId: budget.id,
        isIncome: false,
        isTransfer: false,
        isFloat: false,
        categoryId: null,
        amount: 100,
        includeSubcategories: false,
        ...overrides,
      } as Partial<BudgetCategory>),
    );

  const row = (overrides: Partial<Transaction>) =>
    dataSource.manager.save(
      dataSource.manager.create(Transaction, {
        userId,
        accountId: chequingId,
        transactionDate: "2026-01-15",
        currencyCode: "USD",
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        isTransfer: false,
        ...overrides,
      } as Partial<Transaction>),
    );

  /** Every row of the spec's section 3 truth table. */
  async function truthTableLedger(): Promise<void> {
    await row({ amount: -560, categoryId: cat.Groceries });
    await row({ amount: -80, categoryId: cat.Restaurants });
    await row({ amount: 30, categoryId: cat.Restaurants });
    await row({ amount: -15, categoryId: cat.Parking });
    await row({ amount: -40, categoryId: null });
    await row({ amount: 200, categoryId: null });
    await row({ amount: 100, categoryId: cat["Gifts received"] });
    await row({ amount: 3000, categoryId: cat.Salary });
    // Chequing -> Credit card, both legs in the budget, no category.
    const cardLeg = await row({
      accountId: cardId,
      amount: 800,
      isTransfer: true,
      categoryId: null,
    });
    await row({
      amount: -800,
      isTransfer: true,
      categoryId: null,
      linkedTransactionId: cardLeg.id,
    });
    // A transfer leg holding an Expense category with no line: the float's,
    // as a line on Car payment would count it (INV-BUDGET-005).
    await row({
      amount: -300,
      isTransfer: true,
      categoryId: cat["Car payment"],
    });
    // A transfer holding a Transfer category, with no line of its own.
    await row({ amount: -250, isTransfer: true, categoryId: cat.Savings });
    await row({ accountId: hisaId, amount: -80, categoryId: cat.Restaurants });
    await row({
      amount: -80,
      categoryId: cat.Restaurants,
      status: TransactionStatus.VOID,
    });
    const split = await row({ amount: -70, isSplit: true, categoryId: null });
    for (const [categoryId, amount] of [
      [cat.Groceries, -50],
      [cat.Restaurants, -20],
    ] as const) {
      await dataSource.manager.save(
        dataSource.manager.create(TransactionSplit, {
          transactionId: split.id,
          categoryId,
          amount,
        } as Partial<TransactionSplit>),
      );
    }
    // A share purchase: its cash row is no one's, its fee posting is the float's.
    await asUser(() =>
      investments.create(userId, {
        accountId: brokerageId,
        action: InvestmentAction.BUY,
        transactionDate: "2026-01-15",
        securityId,
        quantity: 1,
        price: 100,
        charges: [
          {
            kind: InvestmentChargeKind.FEE,
            amount: 4.95,
            categoryId: cat["Brokerage fees"],
          },
        ],
      } as never),
    );
  }

  const read = (lines: BudgetCategory[]) =>
    asUser(() =>
      withScopedDb(dataSource, (m) =>
        queryCategorySpending(
          m.getRepository(Transaction),
          m.getRepository(TransactionSplit),
          userId,
          lines,
          START,
          END,
          budget.id,
        ),
      ),
    );

  const spentOf = (
    bc: BudgetCategory,
    spending: Awaited<ReturnType<typeof read>>,
  ) =>
    resolveCategorySpent(
      bc,
      spending.spendingMap,
      spending.transferSpendingMap,
      spending.transferIncomeMap,
    );

  it("counts every row of the truth table on one line or on the float, once", async () => {
    await truthTableLedger();
    const groceries = await line({ categoryId: cat.Groceries, amount: 500 });
    const auto = await line({
      categoryId: cat.Auto,
      amount: 200,
      includeSubcategories: true,
    });
    const salary = await line({
      categoryId: cat.Salary,
      amount: 3000,
      isIncome: true,
    });
    const float = await line({ isFloat: true, amount: 1000 });

    const spending = await read([groceries, auto, salary, float]);

    // Groceries keeps its own overage (560) and its split part (50).
    expect(spentOf(groceries, spending)).toBe(610);
    // Parking rolls up to Auto, never to the float.
    expect(spentOf(auto, spending)).toBe(15);
    // Restaurants 80 - 30 + 20 (split), uncategorized 40, the 4.95 fee and
    // the 300 Car payment transfer leg; the uncategorized transfers are not.
    expect(spentOf(float, spending)).toBeCloseTo(414.95, 8);
    expect(Object.fromEntries(spending.floatBreakdown!)).toEqual({
      [cat.Restaurants]: -70,
      [UNCATEGORIZED_FLOAT_KEY]: -40,
      [cat["Brokerage fees"]]: -4.95,
      [cat["Car payment"]]: -300,
    });
    // The uncategorized 200 deposit is left out, and counted.
    expect(spending.floatSkippedInflows).toBe(1);
    // INV-BUDGET-005: the expense lines and the float are disjoint parts of
    // the 1,039.95 the scope spent, and no category's figure is the float's.
    expect(
      spentOf(groceries, spending) +
        spentOf(auto, spending) +
        spentOf(float, spending),
    ).toBeCloseTo(1039.95, 8);
    expect(spending.spendingMap.has(cat.Restaurants)).toBe(false);
  });

  it("decides what is claimed from the budget's own lines, whatever subset a caller passes", async () => {
    await truthTableLedger();
    await line({ categoryId: cat.Groceries, amount: 500 });
    await line({ categoryId: cat.Restaurants, amount: 300 });
    const float = await line({ isFloat: true, amount: 1000 });

    // A caller evaluating the float alone: Groceries and Restaurants are
    // still the lines', not the float's. With no Auto line here, Parking's 15
    // is unclaimed: 40 uncategorized + 15 + the 4.95 fee + the 300 Car
    // payment transfer leg.
    const spending = await read([float]);

    expect(spentOf(float, spending)).toBeCloseTo(359.95, 8);
    expect(spending.spendingMap.get(FLOAT_SPENDING_KEY)).toBeCloseTo(
      -359.95,
      8,
    );
    expect(spending.floatBreakdown!.has(cat.Restaurants)).toBe(false);
  });

  it("moves a transfer leg from the float to a new line on its category, and the total stays", async () => {
    await truthTableLedger();
    const groceries = await line({ categoryId: cat.Groceries, amount: 500 });
    const float = await line({ isFloat: true, amount: 1000 });
    const before = await read([groceries, float]);
    const carPayment = await line({
      categoryId: cat["Car payment"],
      amount: 300,
    });

    const after = await read([groceries, carPayment, float]);

    expect(spentOf(carPayment, after)).toBe(300);
    expect(spentOf(float, after)).toBeCloseTo(spentOf(float, before) - 300, 8);
    expect(
      spentOf(groceries, after) +
        spentOf(carPayment, after) +
        spentOf(float, after),
    ).toBeCloseTo(spentOf(groceries, before) + spentOf(float, before), 8);
  });

  it("counts an asset's value change on no line and not on the float", async () => {
    // docs/specs/physical-asset-revaluation.md: an Update Value posting is a
    // revaluation, never spending, whether it is a whole row on the asset or
    // a split line, and whatever line holds its category.
    const house = await createTestAccount(dataSource, userId, {
      name: "House",
    });
    cat["Home value"] = (
      await createTestCategory(dataSource, userId, {
        name: "Home value",
        categoryType: "expense",
      })
    ).id;
    await dataSource.manager.update(Account, house.id, {
      accountType: AccountType.ASSET,
      assetCategoryId: cat["Home value"],
    });
    await row({
      accountId: house.id,
      amount: -5000,
      categoryId: cat["Home value"],
    });
    const split = await row({ amount: -75, isSplit: true, categoryId: null });
    for (const [categoryId, amount] of [
      [cat["Home value"], -50],
      [cat.Restaurants, -25],
    ] as const) {
      await dataSource.manager.save(
        dataSource.manager.create(TransactionSplit, {
          transactionId: split.id,
          categoryId,
          amount,
        } as Partial<TransactionSplit>),
      );
    }
    const homeValue = await line({ categoryId: cat["Home value"], amount: 0 });
    const float = await line({ isFloat: true, amount: 1000 });

    // A line on the valuation category reads nothing.
    const lined = await read([homeValue, float]);
    expect(spentOf(homeValue, lined)).toBe(0);
    expect(spentOf(float, lined)).toBe(25);

    // Without that line the float still counts the Restaurants split line
    // alone, never the revaluation.
    await dataSource.manager.delete(BudgetCategory, homeValue.id);
    const unlined = await read([float]);
    expect(spentOf(float, unlined)).toBe(25);
    expect(Object.fromEntries(unlined.floatBreakdown!)).toEqual({
      [cat.Restaurants]: -25,
    });
  });

  describe("the register limited to the float (issue #2922)", () => {
    const lines = async () => {
      await line({ categoryId: cat.Groceries, amount: 500 });
      await line({
        categoryId: cat.Auto,
        amount: 200,
        includeSubcategories: true,
      });
      await line({ categoryId: cat.Salary, amount: 3000, isIncome: true });
      return line({ isFloat: true, amount: 1000 });
    };
    const register = (
      filter: { budgetId: string; categoryId?: string },
      userIdFor = userId,
      amountFrom?: number,
    ) =>
      withUserContext(userIdFor, () =>
        module
          .get(TransactionsService, { strict: false })
          .findAll(
            userIdFor,
            undefined,
            START,
            END,
            undefined,
            undefined,
            1,
            200,
            false,
            undefined,
            undefined,
            amountFrom,
            undefined,
            undefined,
            undefined,
            "date",
            "DESC",
            undefined,
            undefined,
            undefined,
            [],
            undefined,
            undefined,
            filter,
            undefined,
            undefined,
            amountFrom === undefined ? {} : { amountDirection: "any" },
          ),
      );
    /** What a listed row adds: its hydrated split lines, or its own amount. */
    const shown = (rows: Awaited<ReturnType<typeof register>>["data"]) =>
      sumMoney(
        rows.flatMap((row) =>
          row.isSplit
            ? (row.splits ?? []).map((split) => Number(split.amount))
            : [Number(row.amount)],
        ),
      );

    it("lists exactly the register rows the float counts, and their sum", async () => {
      await truthTableLedger();
      const float = await lines();
      const spending = await read([float]);

      const page = await register({ budgetId: budget.id });

      // Restaurants -80, +30 and the split's -20, uncategorized -40, the
      // Car payment transfer leg -300. The 4.95 fee is an investment
      // posting, never a register row.
      expect(
        page.data.map((row) => (row.isSplit ? "split" : Number(row.amount))),
      ).toEqual(expect.arrayContaining([-80, 30, "split", -40, -300]));
      expect(page.data).toHaveLength(5);
      const split = page.data.find((row) => row.isSplit)!;
      expect(split.splits!.map((s) => Number(s.amount))).toEqual([-20]);
      // The calendar shows what the listed lines add up to, not the split.
      expect(split.reportAmount).toBe(-20);
      expect(shown(page.data)).toBe(-410);
      expect(page.startingBalance).toBe(-410);
      expect(shown(page.data)).toBeCloseTo(
        -(spentOf(float, spending) - 4.95),
        8,
      );
    });

    it("lists one breakdown row, and the uncategorized row without its inflows", async () => {
      await truthTableLedger();
      await lines();

      const restaurants = await register({
        budgetId: budget.id,
        categoryId: cat.Restaurants,
      });
      expect(shown(restaurants.data)).toBe(-70);
      expect(restaurants.data).toHaveLength(3);

      const uncategorized = await register({
        budgetId: budget.id,
        categoryId: "uncategorized",
      });
      expect(uncategorized.data.map((row) => Number(row.amount))).toEqual([
        -40,
      ]);

      // A lined category is no row of the float's.
      const groceries = await register({
        budgetId: budget.id,
        categoryId: cat.Groceries,
      });
      expect(groceries.data).toHaveLength(0);
    });

    it.each([undefined, TransactionStatus.VOID])(
      "recategorizes only the split lines the float counts (status %s)",
      async (status) => {
        await truthTableLedger();
        await lines();
        const misc = await createTestCategory(dataSource, userId, {
          name: "Misc",
          categoryType: "expense",
        });
        const page = await register({
          budgetId: budget.id,
          categoryId: cat.Restaurants,
        });

        await withUserContext(userId, () =>
          module
            .get(TransactionBulkUpdateService, { strict: false })
            .bulkUpdate(userId, {
              mode: "ids",
              transactionIds: page.data.map((row) => row.id),
              categoryId: misc.id,
              ...(status ? { status } : {}),
              floatFilter: {
                floatBudgetId: budget.id,
                floatCategoryId: cat.Restaurants,
              },
            } as never),
        );

        // The split's Groceries line, which the register never showed, keeps
        // its category; its Restaurants line moves with the listed rows.
        const lines_ = (await dataSource.query(
          `SELECT s.category_id::text AS category, s.amount::float AS amount
           FROM transaction_splits s JOIN transactions t ON t.id = s.transaction_id
          WHERE t.user_id = $1 ORDER BY s.amount`,
          [userId],
        )) as Array<{ category: string; amount: number }>;
        expect(lines_).toEqual([
          { category: cat.Groceries, amount: -50 },
          { category: misc.id, amount: -20 },
        ]);
      },
    );

    it("starts the balance from what it lists under an amount filter", async () => {
      await truthTableLedger();
      await lines();
      // A size of 50 keeps the split for its whole amount, and the register
      // shows its -20 line: the balance counts that line as well.
      const page = await register({ budgetId: budget.id }, userId, 50);
      expect(page.data.some((row) => row.isSplit)).toBe(true);
      expect(page.startingBalance).toBe(shown(page.data));
    });

    it("totals the month and selects for a bulk command as it lists", async () => {
      await truthTableLedger();
      await lines();

      const months = await withUserContext(userId, () =>
        module
          .get(TransactionsService, { strict: false })
          .getMonthlyTotals(
            userId,
            undefined,
            START,
            END,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            [],
            undefined,
            false,
            { budgetId: budget.id },
          ),
      );
      expect(months).toHaveLength(1);
      expect(months[0]).toMatchObject({ month: "2026-01", total: -410 });

      const count = await withUserContext(userId, () =>
        module
          .get(TransactionBulkUpdateService, { strict: false })
          .countSelection(userId, {
            mode: "filter",
            filters: {
              startDate: START,
              endDate: END,
              floatBudgetId: budget.id,
              floatCategoryId: cat.Restaurants,
            },
          } as never),
      );
      expect(count).toBe(3);
    });

    it("refuses a budget with no float, or another person's", async () => {
      await line({ categoryId: cat.Groceries, amount: 500 });
      await expect(register({ budgetId: budget.id })).rejects.toThrow(
        /has no float/,
      );

      await line({ isFloat: true, amount: 1000 });
      const other = await createTestUserDirect(dataSource);
      await expect(register({ budgetId: budget.id }, other.id)).rejects.toThrow(
        /not found/,
      );
    });
  });

  it("refuses a second float for one budget (INV-BUDGET-006)", async () => {
    await line({ isFloat: true, amount: 1000 });

    await expect(line({ isFloat: true, amount: 500 })).rejects.toThrow(
      /uq_budget_categories_float|duplicate key/,
    );
  });

  it("refuses a second line for one category, beside a float (#2710 M-10)", async () => {
    await line({ categoryId: cat.Groceries, amount: 500 });
    // A float has no category, so the index leaves it alone.
    await line({ isFloat: true, amount: 1000 });

    await expect(
      line({ categoryId: cat.Groceries, amount: 300 }),
    ).rejects.toThrow(/uq_budget_categories_budget_category|duplicate key/);
  });

  it("refuses a float that names a category or is income (INV-BUDGET-006)", async () => {
    await expect(
      line({ isFloat: true, categoryId: cat.Groceries }),
    ).rejects.toThrow(/chk_budget_categories_float|check constraint/);
    await expect(line({ isFloat: true, isIncome: true })).rejects.toThrow(
      /chk_budget_categories_float|check constraint/,
    );
  });
});
