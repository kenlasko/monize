import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { ReportCurrencyService } from "@/built-in-reports/report-currency.service";
import { SpendingReportsService } from "@/built-in-reports/spending-reports.service";
import { CategoriesModule } from "@/categories/categories.module";
import { withUserContext } from "@/common/db/with-context";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { InvestmentChargeKind } from "@/securities/entities/investment-transaction-charge.entity";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { settlePendingPriceWrites } from "@/securities/security-price.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

const FEE = InvestmentChargeKind.FEE;
const TAX = InvestmentChargeKind.TAX;

/**
 * INV-CHARGE-006 end to end, against PostgreSQL through the real writer and
 * the real readers: the BUY and SELL of `docs/specs/investment-charges.md`
 * 6.1 and 6.2 (fees 4.95 and 0.35 and a tax of 15.00 on the purchase, a fee
 * of 4.95 on the sale) realize a gain of 174.75 whether or not their charges
 * have a category. Categorizing every one makes them 25.25 of category
 * expenses, all of it disclosed as `tradingCharges`, and moves no basis, no
 * gain, no stored total and no balance: the two figures are two views of one
 * charge, never added.
 */
describe("a categorized trading charge is in its category and inside the gain (integration)", () => {
  let module: TestingModule;
  let service: InvestmentTransactionsService;
  let dataSource: DataSource;
  let userId: string;
  let brokerageId: string;
  let cashId: string;
  let securityId: string;
  let feeCategoryId: string;
  let taxCategoryId: string;

  const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  const realizedGain = async (): Promise<number | null> => {
    const gains = await asUser(() => service.getRealizedGains(userId));
    expect(gains).toHaveLength(1);
    return gains[0].realizedGain;
  };

  const spending = () =>
    asUser(() =>
      new SpendingReportsService(
        dataSource,
        new ReportCurrencyService(dataSource, {
          getRateIndex: async () => new Map(),
        } as never),
      ).getSpendingByCategory(userId, "2026-01-01", "2026-12-31"),
    );

  const ledger = async () => {
    const rows = await dataSource.query(
      `SELECT action::text AS action, total_amount::text AS total,
              commission::text AS commission
         FROM investment_transactions WHERE user_id = $1
        ORDER BY transaction_date`,
      [userId],
    );
    const [cash] = await dataSource.query(
      `SELECT current_balance::text AS balance FROM accounts WHERE id = $1`,
      [cashId],
    );
    return { rows, balance: cash.balance };
  };

  beforeAll(async () => {
    module = await createIntegrationModule([
      SecuritiesModule,
      CategoriesModule,
    ]);
    service = module.get(InvestmentTransactionsService);
    dataSource = module.get(DataSource);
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
        name: "Transaction tax",
        categoryType: "expense",
      })
    ).id;
  });

  it("realizes 174.75 with no charge categorized and with every one, which then reports 25.25 of expenses", async () => {
    const bought = await asUser(() =>
      service.create(userId, {
        accountId: brokerageId,
        action: InvestmentAction.BUY,
        transactionDate: "2026-01-15",
        securityId,
        quantity: 10,
        price: 500,
        charges: [
          { kind: FEE, amount: 4.95 },
          { kind: FEE, amount: 0.35 },
          { kind: TAX, amount: 15 },
        ],
      }),
    );
    const sold = await asUser(() =>
      service.create(userId, {
        accountId: brokerageId,
        action: InvestmentAction.SELL,
        transactionDate: "2026-03-15",
        securityId,
        quantity: 10,
        price: 520,
        charges: [{ kind: FEE, amount: 4.95 }],
      }),
    );

    // No category: the charges are in the basis and the proceeds only.
    expect(await realizedGain()).toBe(174.75);
    const uncategorized = await spending();
    expect(uncategorized.data).toEqual([]);
    expect(uncategorized.totalSpending).toBe(0);
    const before = await ledger();

    await asUser(() =>
      service.update(userId, bought.id, {
        charges: [
          { kind: FEE, amount: 4.95, categoryId: feeCategoryId },
          { kind: FEE, amount: 0.35, categoryId: feeCategoryId },
          { kind: TAX, amount: 15, categoryId: taxCategoryId },
        ],
      }),
    );
    await asUser(() =>
      service.update(userId, sold.id, {
        charges: [{ kind: FEE, amount: 4.95, categoryId: feeCategoryId }],
      }),
    );

    // Every charge categorized: 25.25 of category expenses, all of it also
    // inside the basis or the proceeds, and the gain is where it was.
    const categorized = await spending();
    expect(
      categorized.data.map((row) => [
        row.categoryId,
        row.total,
        row.tradingCharges,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [feeCategoryId, 10.25, 10.25],
        [taxCategoryId, 15, 15],
      ]),
    );
    expect(categorized.data).toHaveLength(2);
    expect(categorized.totalSpending).toBe(25.25);
    expect(categorized.tradingCharges).toBe(25.25);
    expect(await realizedGain()).toBe(174.75);
    // No stored figure and no balance moved.
    expect(await ledger()).toEqual(before);
    expect(before.rows).toEqual([
      { action: "BUY", total: "5020.30000000", commission: "20.30000000" },
      { action: "SELL", total: "5195.05000000", commission: "4.95000000" },
    ]);
  });
});
