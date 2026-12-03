import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import {
  INVESTMENT_TRANSACTION_SORT_FIELDS,
  InvestmentTransactionSort,
} from "@/securities/investment-register-order";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { withUserContext } from "@/common/db/with-context";
import { createTestAccount } from "../helpers/test-factories";

/**
 * The brokerage register's sort against PostgreSQL (issue #2723). `findAll`
 * pages a query with joins, which TypeORM does through a DISTINCT-id subquery
 * that re-resolves every ORDER BY key; a key it cannot resolve throws only
 * there, so every field is run through a real paged read here.
 */
describe("InvestmentTransactionsService.findAll sorted (integration)", () => {
  let module: TestingModule;
  let service: InvestmentTransactionsService;
  let dataSource: DataSource;
  let userId: string;
  let brokerageAccountId: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    service = module.get(InvestmentTransactionsService);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "action_history",
      "holdings",
      "securities",
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "payees",
      "investment_transactions",
      "monthly_account_balances",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );

    const user = await createTestUserDirect(dataSource);
    userId = user.id;

    const cash = await createTestAccount(dataSource, userId, {
      name: "Brokerage Cash",
      openingBalance: 10000,
      currentBalance: 10000,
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
    brokerageAccountId = brokerage.id;

    const securitiesService = module.get(SecuritiesService);
    const security = (symbol: string) =>
      withUserContext(userId, () =>
        securitiesService.create(userId, {
          symbol,
          name: symbol,
          securityType: "STOCK" as any,
          currencyCode: "USD",
        } as any),
      );
    const aapl = await security("AAPL");
    const msft = await security("MSFT");

    const trade = (
      key: string,
      action: InvestmentAction,
      securityId: string,
      transactionDate: string,
      quantity: number,
      price: number,
    ) =>
      withUserContext(userId, () =>
        service.create(userId, {
          accountId: brokerageAccountId,
          action,
          transactionDate,
          securityId,
          quantity,
          price,
          commission: 0,
        }),
      ).then((row) => {
        ids[key] = row.id;
      });

    // Totals 1000, 1000 and 240: two rows tie on Total, so the date has to
    // break the tie.
    await trade(
      "aaplBuy",
      InvestmentAction.BUY,
      aapl.id,
      "2026-01-15",
      10,
      100,
    );
    await trade("msftBuy", InvestmentAction.BUY, msft.id, "2026-01-10", 5, 200);
    await trade(
      "aaplSell",
      InvestmentAction.SELL,
      aapl.id,
      "2026-01-20",
      2,
      120,
    );
  });

  const page = (sort: InvestmentTransactionSort, pageNumber: number) =>
    withUserContext(userId, () =>
      service.findAll(
        userId,
        [brokerageAccountId],
        undefined,
        undefined,
        pageNumber,
        1,
        undefined,
        undefined,
        undefined,
        undefined,
        sort,
      ),
    );

  /** Every row, read one page at a time so the pager's subquery is exercised. */
  const readAll = async (sort: InvestmentTransactionSort) => {
    const rows: string[] = [];
    for (let n = 1; n <= 3; n++) {
      const result = await page(sort, n);
      expect(result.pagination.total).toBe(3);
      rows.push(...result.data.map((row) => row.id));
    }
    return rows;
  };

  it("orders by the symbol, then by date within one symbol", async () => {
    expect(await readAll({ field: "symbol", direction: "ASC" })).toEqual([
      ids.aaplBuy,
      ids.aaplSell,
      ids.msftBuy,
    ]);
  });

  it("orders by the total, breaking a tie on the date", async () => {
    expect(await readAll({ field: "total", direction: "DESC" })).toEqual([
      ids.aaplBuy,
      ids.msftBuy,
      ids.aaplSell,
    ]);
  });

  it("keeps the newest-first register a caller that sends no sort had", async () => {
    expect(await readAll({ field: "date", direction: "DESC" })).toEqual([
      ids.aaplSell,
      ids.aaplBuy,
      ids.msftBuy,
    ]);
  });

  it.each(
    INVESTMENT_TRANSACTION_SORT_FIELDS.flatMap((field) => [
      [field, "ASC"] as const,
      [field, "DESC"] as const,
    ]),
  )(
    "pages every row exactly once sorted by %s %s",
    async (field, direction) => {
      const rows = await readAll({ field, direction });
      expect([...rows].sort()).toEqual(Object.values(ids).sort());
    },
  );
});
