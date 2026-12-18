import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { CategoriesModule } from "@/categories/categories.module";
import { CategoriesService } from "@/categories/categories.service";
import { CategoryDetailService } from "@/categories/category-detail.service";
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
import { stubFxProviders } from "../helpers/fx-provider-stub";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/**
 * The category page's per-account breakdown over investment postings
 * (INV-CHARGE-005, `docs/specs/investment-charges.md` section 9.4), through
 * the real writer and the real read: a reinvestment posts in its security's
 * currency, which is not its account's, so the account's total converts the
 * posting at the rate on the posting's own day, or is withheld when there is
 * none; and a distribution's linked cash row adds nothing to the category's
 * figure, whatever category it stores.
 */
describe("the category page's per-account breakdown of investment postings (integration)", () => {
  let module: TestingModule;
  let service: InvestmentTransactionsService;
  let dataSource: DataSource;
  let userId: string;
  let brokerageId: string;
  let cashId: string;
  let securityId: string;
  let incomeCategoryId: string;
  let taxCategoryId: string;

  const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  const detail = () =>
    asUser(() =>
      new CategoryDetailService(
        dataSource,
        module.get(CategoriesService),
      ).getDetail(userId, incomeCategoryId),
    );

  // 6.4 of the specification: income 0.85 x 50.00 + 7.50 = 50.00 USD, posted
  // on the CAD brokerage account in the security's currency.
  const reinvest = () =>
    asUser(() =>
      service.create(userId, {
        accountId: brokerageId,
        action: InvestmentAction.REINVEST,
        transactionDate: "2026-03-15",
        securityId,
        quantity: 0.85,
        price: 50,
        charges: [
          {
            kind: InvestmentChargeKind.TAX,
            amount: 7.5,
            categoryId: taxCategoryId,
          },
        ],
        incomeCategoryId,
      }),
    );

  const usdToCad = (rate: number, day: string) =>
    dataSource.query(
      `INSERT INTO exchange_rates (from_currency, to_currency, rate, rate_date)
       VALUES ('USD', 'CAD', $1, $2)`,
      [rate, day],
    );

  beforeAll(async () => {
    module = await createIntegrationModule([
      SecuritiesModule,
      CategoriesModule,
    ]);
    // No live rate provider: a write that finds no stored rate would otherwise
    // fetch one over the network and can outlast the test's timeout (#3128).
    stubFxProviders(module);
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
      "exchange_rates",
      "user_preferences",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2), ('CAD', 'Canadian Dollar', 'CA$', 2)
       ON CONFLICT DO NOTHING`,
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
      currencyCode: "CAD",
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
      currencyCode: "CAD",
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

    incomeCategoryId = (
      await createTestCategory(dataSource, userId, {
        name: "Dividends",
        categoryType: "income",
      })
    ).id;
    taxCategoryId = (
      await createTestCategory(dataSource, userId, {
        name: "Withholding tax",
        categoryType: "expense",
      })
    ).id;
  });

  it("converts a reinvestment's posting into its account's currency at the rate on its own day", async () => {
    // The newest rate on or before the 15th, not the one struck after it.
    await usdToCad(1.4, "2026-03-14");
    await usdToCad(1.5, "2026-03-16");
    await reinvest();

    const { stats, accounts } = await detail();

    expect(stats.transactionCount).toBe(1);
    expect(accounts).toEqual([
      expect.objectContaining({
        accountId: brokerageId,
        currencyCode: "CAD",
        transactionCount: 1,
        // 50.00 USD at 1.40.
        total: 70,
        lastTransactionDate: "2026-03-15",
        convertedCurrency: "USD",
        // Straight from the posting's own currency, never back through CAD.
        convertedTotal: 50,
      }),
    ]);
  });

  it("withholds the account's total when the posting has no rate into its currency", async () => {
    // A stored rate keeps the write from fetching one from a provider (a
    // network call that can outlast the test's timeout when the provider
    // stalls); the read must then find none.
    await usdToCad(1.4, "2026-03-14");
    await reinvest();
    await dataSource.query(`DELETE FROM exchange_rates`);

    const { stats, accounts } = await detail();

    expect(stats.transactionCount).toBe(1);
    // The account is listed and its figure is unknown: neither left out nor
    // read as a confident zero.
    expect(accounts).toEqual([
      expect.objectContaining({
        accountId: brokerageId,
        currencyCode: "CAD",
        transactionCount: 1,
        total: null,
        // The posting is already in the reporting currency.
        convertedTotal: 50,
      }),
    ]);
  });

  it("counts a distribution once, by its posting, however its cash row is categorized", async () => {
    await usdToCad(1.4, "2026-03-14");
    await reinvest();
    const paid = await asUser(() =>
      service.create(userId, {
        accountId: brokerageId,
        action: InvestmentAction.DIVIDEND,
        transactionDate: "2026-02-15",
        securityId,
        price: 10,
        exchangeRate: 1.36,
        incomeCategoryId,
      }),
    );
    // As an import of an earlier release could leave it.
    const [row] = await dataSource.query(
      `SELECT transaction_id FROM investment_transactions WHERE id = $1`,
      [paid.id],
    );
    await dataSource.query(
      `UPDATE transactions SET category_id = $1 WHERE id = $2`,
      [incomeCategoryId, row.transaction_id],
    );

    const { stats, accounts } = await detail();

    expect(stats.transactionCount).toBe(2);
    expect(
      Object.fromEntries(
        accounts.map((account) => [
          account.accountId,
          [account.total, account.convertedTotal],
        ]),
      ),
    ).toEqual({
      [brokerageId]: [70, 50],
      // 10.00 USD at the row's own 1.36: the posting, not the cash row as
      // well, and back to 10.00 USD at the same rate.
      [cashId]: [13.6, 10],
    });
  });
});
