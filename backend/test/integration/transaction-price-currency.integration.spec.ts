import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { withUserContext } from "@/common/db/with-context";
import { NetWorthService } from "@/net-worth/net-worth.service";
import { SecuritiesModule } from "@/securities/securities.module";
import {
  SecurityPriceService,
  settlePendingPriceWrites,
} from "@/securities/security-price.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * INV-PRICE-001, the transaction-derived path: a trade price becomes a
 * `security_prices` row (read in the security's currency) only when it is in
 * the security's currency -- its own rate converts it, or it settled in the
 * security's currency. An import's cross-currency trade left at rate 1 ("no
 * rate found") is in the account's currency and must not be averaged in.
 *
 * A USD security held in a CAD brokerage whose cash account is CAD, plus a
 * USD cash account a trade can settle in. Each date is one case.
 */
describe("transaction-derived prices are in the security's currency (integration)", () => {
  jest.setTimeout(120000);

  let module: TestingModule;
  let dataSource: DataSource;
  let prices: SecurityPriceService;
  let userId: string;
  let cadCashId: string;
  let brokerageId: string;
  let usdCashId: string;
  let usdSecurityId: string;
  let cadSecurityId: string;

  /** Converted at its own rate: 100 USD at 1.37. */
  const CONVERTED = "2026-03-02";
  /** Settled in the security's currency at rate 1: 101 USD. */
  const SETTLED_IN_USD = "2026-03-03";
  /** An import's unconverted row: 137 CAD stored at rate 1. */
  const UNCONVERTED = "2026-03-04";
  /** One converted (102) and one unconverted (140 CAD) row on one day. */
  const MIXED = "2026-03-05";
  /** No cash row, account CAD, rate 1: 138 CAD. */
  const NO_CASH_UNCONVERTED = "2026-03-06";

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    dataSource = module.get(DataSource);
    prices = module.get(SecurityPriceService);
  });

  afterAll(async () => {
    await settlePendingPriceWrites();
    if (module) await module.close();
  });

  async function investmentAccount(
    name: string,
    currencyCode: string,
    subType: AccountSubType,
    linkedAccountId: string | null = null,
  ): Promise<string> {
    const account = await createTestAccount(dataSource, userId, {
      name,
      currencyCode,
    });
    await dataSource.manager.update(Account, account.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: subType,
      linkedAccountId,
    });
    return account.id;
  }

  async function security(symbol: string, currency: string): Promise<string> {
    const [row] = await dataSource.query(
      `INSERT INTO securities (user_id, symbol, name, security_type, currency_code)
       VALUES ($1, $2, $2, 'STOCK', $3) RETURNING id`,
      [userId, symbol, currency],
    );
    return row.id;
  }

  async function cashRow(
    accountId: string,
    currency: string,
    date: string,
    amount: number,
  ): Promise<string> {
    const [row] = await dataSource.query(
      `INSERT INTO transactions
         (user_id, account_id, transaction_date, amount, currency_code)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [userId, accountId, date, amount, currency],
    );
    return row.id;
  }

  async function buy(
    securityId: string,
    date: string,
    price: number,
    exchangeRate: number,
    transactionId: string | null,
  ): Promise<void> {
    await dataSource.query(
      `INSERT INTO investment_transactions
         (user_id, account_id, security_id, transaction_id, action,
          transaction_date, quantity, price, total_amount, exchange_rate)
       VALUES ($1, $2, $3, $4, 'BUY', $5, 1, $6, $6, $7)`,
      [
        userId,
        brokerageId,
        securityId,
        transactionId,
        date,
        price,
        exchangeRate,
      ],
    );
  }

  async function storedPrices(securityId: string): Promise<[string, number][]> {
    const rows: Array<{ price_date: string; close_price: string }> =
      await dataSource.query(
        `SELECT TO_CHAR(price_date, 'YYYY-MM-DD') AS price_date, close_price
           FROM security_prices WHERE security_id = $1 ORDER BY price_date`,
        [securityId],
      );
    return rows.map((r) => [r.price_date, Number(r.close_price)]);
  }

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "security_prices",
      "investment_transactions",
      "securities",
      "transaction_splits",
      "transactions",
      "accounts",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2), ('CAD', 'Canadian Dollar', 'CA$', 2)
       ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    cadCashId = await investmentAccount(
      "Cash",
      "CAD",
      AccountSubType.INVESTMENT_CASH,
    );
    brokerageId = await investmentAccount(
      "Brokerage",
      "CAD",
      AccountSubType.INVESTMENT_BROKERAGE,
      cadCashId,
    );
    usdCashId = (
      await createTestAccount(dataSource, userId, {
        name: "USD chequing",
        currencyCode: "USD",
      })
    ).id;
    usdSecurityId = await security("USDX", "USD");
    cadSecurityId = await security("CADX", "CAD");

    await buy(
      usdSecurityId,
      CONVERTED,
      100,
      1.37,
      await cashRow(cadCashId, "CAD", CONVERTED, -137),
    );
    await buy(
      usdSecurityId,
      SETTLED_IN_USD,
      101,
      1,
      await cashRow(usdCashId, "USD", SETTLED_IN_USD, -101),
    );
    await buy(
      usdSecurityId,
      UNCONVERTED,
      137,
      1,
      await cashRow(cadCashId, "CAD", UNCONVERTED, -137),
    );
    await buy(
      usdSecurityId,
      MIXED,
      102,
      1.36,
      await cashRow(cadCashId, "CAD", MIXED, -138.72),
    );
    await buy(
      usdSecurityId,
      MIXED,
      140,
      1,
      await cashRow(cadCashId, "CAD", MIXED, -140),
    );
    await buy(usdSecurityId, NO_CASH_UNCONVERTED, 138, 1, null);
    // A CAD security in the CAD brokerage: the same currency, rate 1.
    await buy(cadSecurityId, CONVERTED, 50, 1, null);
  });

  const EXPECTED_USD: [string, number][] = [
    [CONVERTED, 100],
    [SETTLED_IN_USD, 101],
    [MIXED, 102],
  ];

  it("backfillTransactionPrices averages only rows in the security's currency", async () => {
    await withUserContext(userId, () => prices.backfillTransactionPrices());

    expect(await storedPrices(usdSecurityId)).toEqual(EXPECTED_USD);
    expect(await storedPrices(cadSecurityId)).toEqual([[CONVERTED, 50]]);
  });

  it("upsertTransactionPrice writes the same, and nothing for a day with no qualifying row", async () => {
    for (const date of [
      CONVERTED,
      SETTLED_IN_USD,
      UNCONVERTED,
      MIXED,
      NO_CASH_UNCONVERTED,
    ]) {
      await withUserContext(userId, () =>
        prices.upsertTransactionPrice(usdSecurityId, date),
      );
    }

    expect(await storedPrices(usdSecurityId)).toEqual(EXPECTED_USD);
  });

  it("upsertTransactionPrice removes a transaction-derived row the unconverted trade left", async () => {
    await dataSource.query(
      `INSERT INTO security_prices (security_id, price_date, close_price, source)
       VALUES ($1, $2, 137, 'buy')`,
      [usdSecurityId, UNCONVERTED],
    );

    await withUserContext(userId, () =>
      prices.upsertTransactionPrice(usdSecurityId, UNCONVERTED),
    );

    expect(await storedPrices(usdSecurityId)).toEqual([]);
  });

  it("the valuation fallback series reads the same observations", async () => {
    const netWorth = module.get(NetWorthService, { strict: false });
    const { txFallback } = await withUserContext(userId, () =>
      netWorth.loadValuationSeries(
        [usdSecurityId, cadSecurityId],
        "2026-03-01",
        "2026-03-31",
      ),
    );

    expect(
      (txFallback.get(usdSecurityId) ?? []).map((p) => [p.date, p.close]),
    ).toEqual(EXPECTED_USD);
    expect(
      (txFallback.get(cadSecurityId) ?? []).map((p) => [p.date, p.close]),
    ).toEqual([[CONVERTED, 50]]);
  });

  it("the fallback's pre-window observation skips an unconverted day", async () => {
    const netWorth = module.get(NetWorthService, { strict: false });
    const { txFallback } = await withUserContext(userId, () =>
      netWorth.loadValuationSeries([usdSecurityId], "2026-03-07", "2026-03-31"),
    );

    // The newest qualifying day before the window is MIXED, not the
    // unconverted NO_CASH_UNCONVERTED day after it.
    expect(
      (txFallback.get(usdSecurityId) ?? []).map((p) => [p.date, p.close]),
    ).toEqual([[MIXED, 102]]);
  });
});
