import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { TransactionsModule } from "@/transactions/transactions.module";
import { PayeeDetailService } from "@/payees/payee-detail.service";
import { CategoryDetailService } from "@/categories/category-detail.service";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { withUserContext } from "@/common/db/with-context";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
  createTestPayee,
} from "../helpers/test-factories";

/**
 * The largest transaction of a payee or a category is the largest in the
 * reader's reporting currency (INV-FX-001, INV-FX-002), not the largest raw
 * amount: 10,000 JPY at 0.0067 is 67 USD and does not outrank 500 USD. With a
 * currency that has no rate the largest is unknown, never a guess.
 */
describe("the largest transaction across currencies (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let userId: string;
  let payeeId: string;
  let categoryId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([TransactionsModule]);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "exchange_rates",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "accounts",
      "categories",
      "payees",
      "user_preferences",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES
         ('JPY', 'Yen', 'Y', 0),
         ('USD', 'US Dollar', '$', 2)
       ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    await dataSource.query(
      `INSERT INTO user_preferences (user_id, default_currency) VALUES ($1, 'USD')`,
      [userId],
    );
    payeeId = (await createTestPayee(dataSource, userId, { name: "Shop" })).id;
    categoryId = (
      await createTestCategory(dataSource, userId, { name: "Travel" })
    ).id;
    const usd = await createTestAccount(dataSource, userId, {
      name: "US",
      accountType: "CHEQUING",
      currencyCode: "USD",
    });
    const jpy = await createTestAccount(dataSource, userId, {
      name: "JP",
      accountType: "CHEQUING",
      currencyCode: "JPY",
    });
    const row = (accountId: string, amount: number, currencyCode: string) =>
      dataSource.manager.save(
        dataSource.manager.create(Transaction, {
          userId,
          accountId,
          payeeId,
          categoryId,
          amount,
          currencyCode,
          exchangeRate: 1,
          transactionDate: "2026-03-10",
          status: TransactionStatus.UNRECONCILED,
          isSplit: false,
          isTransfer: false,
        } as Partial<Transaction>),
      );
    await row(usd.id, -500, "USD");
    await row(jpy.id, -10000, "JPY");
  });

  const addJpyRate = () =>
    dataSource.query(
      `INSERT INTO exchange_rates (from_currency, to_currency, rate_date, rate, source)
       VALUES ('JPY', 'USD', '2026-03-01'::DATE, 0.0067000000, 'test')`,
    );

  const payeeDetail = () =>
    withUserContext(userId, () =>
      new PayeeDetailService(dataSource, {
        findOne: async () => ({ id: payeeId }),
      } as never).getDetail(userId, payeeId),
    );

  const categoryDetail = () =>
    withUserContext(userId, () =>
      new CategoryDetailService(dataSource, {
        findOne: async () => ({ id: categoryId }),
      } as never).getDetail(userId, categoryId),
    );

  it.each([
    ["payee", payeeDetail],
    ["category", categoryDetail],
  ])("%s: 500 USD outranks 10,000 JPY worth 67 USD", async (_n, read) => {
    await addJpyRate();
    const detail = await read();
    expect(detail.largestTransaction).toMatchObject({
      amount: -500,
      currencyCode: "USD",
    });
    expect(detail.largestTransactionMissingRates).toBeNull();
  });

  it.each([
    ["payee", payeeDetail],
    ["category", categoryDetail],
  ])("%s: no JPY rate leaves the largest unknown", async (_n, read) => {
    const detail = await read();
    expect(detail.largestTransaction).toBeNull();
    expect(detail.largestTransactionMissingRates).toEqual({
      currencies: ["JPY"],
      reportingCurrency: "USD",
    });
  });
});
