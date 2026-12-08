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
import { queryCategorySpending } from "@/budgets/budget-spending.util";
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
 * A budget line that includes its subcategories, against PostgreSQL
 * (`docs/specs/budget-subcategory-rollup.md`, INV-BUDGET-004; VER-001: what
 * the database decides is proved on the database). The spec's worked example:
 * a 300 Gifts line with the switch on, with Charity spent through a split,
 * Donation fees through an investment charge posting, and Birthdays on a line
 * of its own; and a Transfer category's line taking its subcategory's legs off
 * the per-account transfer line.
 *
 * Every row is read through `queryCategorySpending`, the one actuals read: the
 * `ARRAY(...)` reads of the budget's own lines (`include_subcategories`
 * included), the widened category filter over transactions, splits and
 * postings, and the overlap rule's list of Transfer categories.
 */
describe("budget lines that include their subcategories (integration)", () => {
  jest.setTimeout(90000);

  let module: TestingModule;
  let dataSource: DataSource;
  let investments: InvestmentTransactionsService;
  let userId: string;
  let chequingId: string;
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
      categoryType: "expense" | "transfer" = "expense",
    ) => {
      cat[name] = (
        await createTestCategory(dataSource, userId, {
          name,
          categoryType,
          ...(parent ? { parentId: cat[parent] } : {}),
        })
      ).id;
    };
    await category("Gifts");
    await category("Charity", "Gifts");
    await category("Donation fees", "Gifts");
    await category("Birthdays", "Gifts");
    await category("Groceries");
    await category("Savings", undefined, "transfer");
    await category("TFSA contributions", "Savings", "transfer");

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

  /** Gifts' own row, Charity through a split, Birthdays, a Donation fees charge. */
  async function giftsSpending(): Promise<void> {
    await row({ amount: -10, categoryId: cat.Gifts });
    const split = await row({ amount: -80, isSplit: true, categoryId: null });
    for (const [categoryId, amount] of [
      [cat.Charity, -50],
      [cat.Groceries, -30],
    ] as const) {
      await dataSource.manager.save(
        dataSource.manager.create(TransactionSplit, {
          transactionId: split.id,
          categoryId,
          amount,
        } as Partial<TransactionSplit>),
      );
    }
    await row({ amount: -120, categoryId: cat.Birthdays });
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
            categoryId: cat["Donation fees"],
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

  it("counts each subcategory's split, posting and row on its closest covering line, once", async () => {
    await giftsSpending();
    const gifts = await line({
      categoryId: cat.Gifts,
      amount: 300,
      includeSubcategories: true,
    });
    const birthdays = await line({ categoryId: cat.Birthdays, amount: 150 });

    const spending = await read([gifts, birthdays]);

    // Gifts: its own 10, Charity's split 50, the 4.95 fee posting.
    expect(spending.spendingMap.get(cat.Gifts)).toBe(-64.95);
    // Birthdays keeps its own line's rows; Gifts does not count them.
    expect(spending.spendingMap.get(cat.Birthdays)).toBe(-120);
    // No subcategory has a figure of its own, and Groceries has no line.
    expect([...spending.spendingMap.keys()].sort()).toEqual(
      [cat.Gifts, cat.Birthdays].sort(),
    );
    // The line totals are disjoint: 184.95 spent across the two, once.
    expect(
      [...spending.spendingMap.values()].reduce((a, b) => a + b, 0),
    ).toBeCloseTo(-184.95, 8);
    // The fee is a trading charge inside Gifts' figure (spec 10 of charges).
    expect(spending.tradingChargesMap?.get(cat.Gifts)).toBe(4.95);
  });

  it("reads the switch and the child's line from the database, not from the lines a caller passes", async () => {
    await giftsSpending();
    await line({
      categoryId: cat.Gifts,
      amount: 300,
      includeSubcategories: true,
    });
    await line({ categoryId: cat.Birthdays, amount: 150 });

    // A caller holding a stale Gifts line (switch off) and only that line:
    // the budget's own rows still decide what Gifts owns.
    const stale = {
      id: "stale",
      budgetId: budget.id,
      categoryId: cat.Gifts,
      isIncome: false,
      isTransfer: false,
      transferAccountId: null,
      includeSubcategories: false,
      amount: 300,
    } as unknown as BudgetCategory;
    const spending = await read([stale]);

    expect(spending.spendingMap.get(cat.Gifts)).toBe(-64.95);
    expect(spending.spendingMap.has(cat.Birthdays)).toBe(false);
  });

  it("counts nothing below a line with the switch off", async () => {
    await giftsSpending();
    const gifts = await line({ categoryId: cat.Gifts, amount: 300 });

    const spending = await read([gifts]);

    expect(spending.spendingMap.get(cat.Gifts)).toBe(-10);
  });

  it("takes a Transfer subcategory's legs off the per-account transfer line", async () => {
    // Chequing -> HISA (excluded), both legs holding TFSA contributions.
    const inbound = await row({
      accountId: hisaId,
      amount: 200,
      isTransfer: true,
      categoryId: cat["TFSA contributions"],
    });
    const outbound = await row({
      accountId: chequingId,
      amount: -200,
      isTransfer: true,
      categoryId: cat["TFSA contributions"],
      linkedTransactionId: inbound.id,
    });
    await dataSource.query(
      `UPDATE transactions SET linked_transaction_id = $2 WHERE id = $1`,
      [inbound.id, outbound.id],
    );
    const savings = await line({
      categoryId: cat.Savings,
      amount: 500,
      includeSubcategories: true,
    });
    const toHisa = await line({
      isTransfer: true,
      transferAccountId: hisaId,
      amount: 500,
    });

    const spending = await read([savings, toHisa]);

    expect(spending.spendingMap.get(cat.Savings)).toBe(-200);
    expect(spending.transferSpendingMap.get(hisaId) ?? 0).toBe(0);
  });
});
