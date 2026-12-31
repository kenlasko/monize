import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { withUserContext } from "@/common/db/with-context";
import { lockHoldingScope } from "@/common/db/locks";
import { withScopedDb } from "@/common/db/scoped-db";
import { NetWorthService } from "@/net-worth/net-worth.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import {
  SecurityPriceService,
  settlePendingPriceWrites,
} from "@/securities/security-price.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { holdLock, waitForLockWaiters } from "../helpers/race";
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
  /**
   * A REINVEST (no cash row) in a CAD brokerage whose linked cash account is
   * USD: the API resolves USD -> USD and stores 1, so 103 is USD.
   */
  const LINKED_USD_REINVEST = "2026-02-26";
  /** A BUY funded from the USD account whose cash row is gone, rate 1: 104 USD. */
  const FUNDED_IN_USD = "2026-02-27";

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
    options: {
      accountId?: string;
      action?: string;
      fundingAccountId?: string;
    } = {},
  ): Promise<void> {
    await dataSource.query(
      `INSERT INTO investment_transactions
         (user_id, account_id, security_id, transaction_id, action,
          transaction_date, quantity, price, total_amount, exchange_rate,
          funding_account_id)
       VALUES ($1, $2, $3, $4, $8, $5, 1, $6, $6, $7, $9)`,
      [
        userId,
        options.accountId ?? brokerageId,
        securityId,
        transactionId,
        date,
        price,
        exchangeRate,
        options.action ?? "BUY",
        options.fundingAccountId ?? null,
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
       VALUES ('USD', 'US Dollar', '$', 2), ('CAD', 'Canadian Dollar', 'CA$', 2),
              ('EUR', 'Euro', '€', 2)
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
    const usdLinkedCashId = await investmentAccount(
      "USD cash",
      "USD",
      AccountSubType.INVESTMENT_CASH,
    );
    const usdLinkedBrokerageId = await investmentAccount(
      "Brokerage with USD cash",
      "CAD",
      AccountSubType.INVESTMENT_BROKERAGE,
      usdLinkedCashId,
    );
    await buy(usdSecurityId, LINKED_USD_REINVEST, 103, 1, null, {
      accountId: usdLinkedBrokerageId,
      action: "REINVEST",
    });
    await buy(usdSecurityId, FUNDED_IN_USD, 104, 1, null, {
      fundingAccountId: usdCashId,
    });
    // A CAD security in the CAD brokerage: the same currency, rate 1.
    await buy(cadSecurityId, CONVERTED, 50, 1, null);
  });

  const EXPECTED_USD: [string, number][] = [
    [LINKED_USD_REINVEST, 103],
    [FUNDED_IN_USD, 104],
    [CONVERTED, 100],
    [SETTLED_IN_USD, 101],
    [MIXED, 102],
  ];

  it("backfillTransactionPrices averages only rows in the security's currency", async () => {
    await withUserContext(userId, () => prices.backfillTransactionPrices());

    expect(await storedPrices(usdSecurityId)).toEqual(EXPECTED_USD);
    expect(await storedPrices(cadSecurityId)).toEqual([[CONVERTED, 50]]);
  });

  it("backfillTransactionPrices averages after its lock, not when it scanned", async () => {
    // An edit in flight; the trade changes while the backfill waits for it.
    const edit = await holdLock(
      dataSource,
      `SELECT id FROM securities WHERE id = $1 FOR UPDATE`,
      [usdSecurityId],
    );
    const backfill = withUserContext(userId, () =>
      prices.backfillTransactionPrices(),
    );
    backfill.catch(() => undefined);
    try {
      await waitForLockWaiters(dataSource, 1, { blockedBy: edit });
      await dataSource.query(
        `UPDATE investment_transactions SET price = 105
          WHERE security_id = $1 AND transaction_date = $2`,
        [usdSecurityId, SETTLED_IN_USD],
      );
    } finally {
      await edit.release();
    }
    await backfill;

    expect(await storedPrices(usdSecurityId)).toEqual(
      EXPECTED_USD.map(([date, price]) => [
        date,
        date === SETTLED_IN_USD ? 105 : price,
      ]),
    );
  });

  it("upsertTransactionPrice writes the same, and nothing for a day with no qualifying row", async () => {
    for (const date of [
      LINKED_USD_REINVEST,
      FUNDED_IN_USD,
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

  it("backfillTransactionPrices removes a row an unconverted day left, and only such a row", async () => {
    // 137 on the unconverted day is what the backfill stored before the
    // filter; 99 on a day with no trade at all is not this pass's to judge.
    await dataSource.query(
      `INSERT INTO security_prices (security_id, price_date, close_price, source)
       VALUES ($1, $2, 137, 'buy'), ($1, '2026-03-20', 99, 'buy')`,
      [usdSecurityId, UNCONVERTED],
    );

    await withUserContext(userId, () => prices.backfillTransactionPrices());

    expect(await storedPrices(usdSecurityId)).toEqual([
      ...EXPECTED_USD,
      ["2026-03-20", 99],
    ]);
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
        "2026-02-01",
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

  describe("after the security's currency changes (issue #3465)", () => {
    const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);
    const setCurrency = async (currencyCode: string) => {
      await asUser(() =>
        module
          .get(SecuritiesService)
          .update(userId, usdSecurityId, { currencyCode }),
      );
      await settlePendingPriceWrites();
      await settlePendingHistoryWrites();
    };
    const backfilled = async () => {
      await asUser(() => prices.backfillTransactionPrices());
      return storedPrices(usdSecurityId);
    };
    const fallback = async () => {
      const { txFallback } = await asUser(() =>
        module
          .get(NetWorthService, { strict: false })
          .loadValuationSeries([usdSecurityId], "2026-02-01", "2026-03-31"),
      );
      return (txFallback.get(usdSecurityId) ?? []).map((p) => [
        p.date,
        p.close,
      ]);
    };
    const recorded = async (date: string) =>
      (
        await dataSource.query(
          `SELECT exchange_rate::FLOAT AS rate, recorded_price_currency AS code
             FROM investment_transactions
            WHERE security_id = $1 AND transaction_date = $2
            ORDER BY exchange_rate`,
          [usdSecurityId, date],
        )
      ).map((r: { rate: number; code: string | null }) => [r.rate, r.code]);

    /** What is in CAD: the trades nothing converted, never the USD ones. */
    const IN_CAD: [string, number][] = [
      [UNCONVERTED, 137],
      [MIXED, 140],
      [NO_CASH_UNCONVERTED, 138],
    ];

    it("a trade with its own rate is not read in the new currency", async () => {
      await setCurrency("CAD");

      expect(await recorded(CONVERTED)).toEqual([[1.37, "USD"]]);
      expect(await recorded(MIXED)).toEqual([
        [1, null],
        [1.36, "USD"],
      ]);
      expect(await backfilled()).toEqual(IN_CAD);
      expect(await fallback()).toEqual(IN_CAD);
    });

    it("undo and redo of the change read the trades as before and after it", async () => {
      await setCurrency("CAD");
      const history = module.get(ActionHistoryService, { strict: false });

      await asUser(() => history.undo(userId));
      expect(await backfilled()).toEqual(EXPECTED_USD);
      expect(await fallback()).toEqual(EXPECTED_USD);

      // Entered in USD again, before the redo.
      await buy(usdSecurityId, "2026-03-10", 105, 1.4, null);
      await asUser(() => history.redo(userId));
      expect(await recorded("2026-03-10")).toEqual([[1.4, "USD"]]);
      expect(await backfilled()).toEqual(IN_CAD);
      expect(await fallback()).toEqual(IN_CAD);
    });

    it("a trade settled in the old currency is recorded too, so a rate given later does not vouch for it", async () => {
      await setCurrency("CAD");
      expect(await recorded(SETTLED_IN_USD)).toEqual([[1, "USD"]]);
      expect(await recorded(UNCONVERTED)).toEqual([[1, null]]);

      await dataSource.query(
        `UPDATE investment_transactions SET exchange_rate = 0.73
          WHERE security_id = $1 AND transaction_date = $2`,
        [usdSecurityId, SETTLED_IN_USD],
      );
      expect(await backfilled()).toEqual(IN_CAD);
      expect(await fallback()).toEqual(IN_CAD);
    });

    it("waits for a trade being edited instead of deadlocking with it", async () => {
      let edited!: () => void;
      const holding = new Promise<void>((resolve) => (edited = resolve));
      let goOn!: () => void;
      const parked = new Promise<void>((resolve) => (goOn = resolve));
      // A trade's edit: the holdings lock, its row, then its security.
      const trade = asUser(() =>
        withScopedDb(dataSource, async (m) => {
          await lockHoldingScope(m, [brokerageId]);
          await m.query(
            `SELECT 1 FROM investment_transactions
              WHERE security_id = $1 AND transaction_date = $2 FOR UPDATE`,
            [usdSecurityId, CONVERTED],
          );
          edited();
          await parked;
          await m.query(
            `SELECT 1 FROM securities WHERE id = $1 FOR KEY SHARE`,
            [usdSecurityId],
          );
        }),
      );
      await holding;
      const change = setCurrency("CAD");
      change.catch(() => undefined);
      try {
        await waitForLockWaiters(dataSource, 1);
      } finally {
        goOn();
      }
      await Promise.all([trade, change]);
      expect(await recorded(CONVERTED)).toEqual([[1.37, "USD"]]);
    });

    it("an edit keeps the recorded currency until the price is entered again", async () => {
      await setCurrency("EUR");
      const [{ id }] = await dataSource.query(
        `SELECT id FROM investment_transactions
          WHERE security_id = $1 AND transaction_date = $2`,
        [usdSecurityId, CONVERTED],
      );
      const edit = async (dto: object) => {
        await asUser(() =>
          module
            .get(InvestmentTransactionsService)
            .update(userId, id, dto as never),
        );
        await settlePendingPriceWrites();
        await settlePendingHistoryWrites();
      };

      // The form resends the price, and by itself asks for a rate from the new
      // currency, when only the description was edited.
      await edit({ description: "note", price: 100, exchangeRate: 1.5 });
      expect(await recorded(CONVERTED)).toEqual([[1.5, "USD"]]);

      // The same price saved again is no repair.
      await edit({ price: 100 });
      expect(await recorded(CONVERTED)).toEqual([[1.5, "USD"]]);
      expect(await storedPrices(usdSecurityId)).toEqual([]);

      // A quantity corrected with its total: the price is only worked out again.
      await edit({ quantity: 3, price: 100, totalAmount: 300.01 });
      expect(await recorded(CONVERTED)).toEqual([[1.5, "USD"]]);

      // Deleted and restored, it is still the price entered in USD.
      const trades = module.get(InvestmentTransactionsService);
      await asUser(() => trades.remove(userId, id));
      await settlePendingPriceWrites();
      await settlePendingHistoryWrites();
      const history = module.get(ActionHistoryService, { strict: false });
      await asUser(() => history.undo(userId));
      expect(await recorded(CONVERTED)).toEqual([[1.5, "USD"]]);

      // The documented repair: a different price, then the right one.
      await edit({ price: 90 });
      expect(await recorded(CONVERTED)).toEqual([[1.5, null]]);
      await edit({ price: 100 });
      expect(await recorded(CONVERTED)).toEqual([[1.5, null]]);
      expect(await storedPrices(usdSecurityId)).toEqual([[CONVERTED, 100]]);
    });

    it("a new quantity and total at another price enter a new price", async () => {
      await setCurrency("EUR");
      const [{ id }] = await dataSource.query(
        `SELECT id FROM investment_transactions
          WHERE security_id = $1 AND transaction_date = $2`,
        [usdSecurityId, CONVERTED],
      );
      await asUser(() =>
        module
          .get(InvestmentTransactionsService)
          .update(userId, id, { quantity: 3, totalAmount: 270 } as never),
      );
      await settlePendingPriceWrites();
      await settlePendingHistoryWrites();
      expect(await recorded(CONVERTED)).toEqual([[1.37, null]]);
      expect(await storedPrices(usdSecurityId)).toEqual([[CONVERTED, 90]]);
    });
  });
});
