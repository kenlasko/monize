import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { addDaysYMD, formatDateYMD } from "@/common/date-utils";
import { withUserContext } from "@/common/db/with-context";
import { ExchangeRateService } from "@/currencies/exchange-rate.service";
import { FxProviderChain } from "@/currencies/providers/fx-provider-chain";
import { Security } from "@/securities/entities/security.entity";
import { SecuritiesService } from "@/securities/securities.service";
import { SecuritiesModule } from "@/securities/securities.module";
import {
  SecurityPriceService,
  settlePendingPriceWrites,
} from "@/securities/security-price.service";
import { YahooFinanceService } from "@/securities/yahoo-finance.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * INV-PRICE-002 against real rows: a coin recorded in rand and priced from
 * `BTC-EUR`. The euro is a currency nobody on the server has chosen, so its
 * rates can only be stored if the conversion creates its reference row first.
 */
describe("a coin's prices are converted from its pair's currency (integration)", () => {
  jest.setTimeout(120000);

  let module: TestingModule;
  let dataSource: DataSource;
  let prices: SecurityPriceService;
  let userId: string;
  let security: Security;
  let accountId: string;
  let dailySeries: jest.SpyInstance;
  let bars: jest.SpyInstance;

  const today = formatDateYMD(new Date());
  const day = (ago: number) => addDaysYMD(today, -ago);
  const bar = (date: string, close: number) => ({
    date: new Date(`${date}T00:00:00.000Z`),
    open: close,
    high: close,
    low: close,
    close,
    adjClose: close,
    volume: 1000,
  });

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    dataSource = module.get(DataSource);
    prices = module.get(SecurityPriceService);
    const yahoo = module.get(YahooFinanceService, { strict: false });
    bars = jest.spyOn(yahoo, "fetchHistoricalSeries").mockResolvedValue({
      prices: [bar(day(3), 100), bar(day(2), 200)],
      currencyCode: "EUR",
    } as never);
    jest.spyOn(yahoo, "fetchQuote").mockImplementation(
      async () =>
        ({
          symbol: "BTC-EUR",
          regularMarketPrice: 210,
          regularMarketTime: Date.parse(`${day(2)}T12:00:00Z`) / 1000,
          currencyCode: "EUR",
          provider: "yahoo",
        }) as never,
    );
    const chain = module.get(FxProviderChain, { strict: false });
    dailySeries = jest.spyOn(chain, "dailySeries").mockImplementation(
      async () =>
        ({
          points: [{ from: "EUR", to: "ZAR", rate: 20, date: day(4) }],
          answered: true,
          carried: true,
          source: "test_fx",
        }) as never,
    );
  });

  afterAll(async () => {
    await settlePendingPriceWrites();
    jest.restoreAllMocks();
    if (module) await module.close();
  });

  beforeEach(async () => {
    dailySeries.mockClear();
    await cleanTables(dataSource, [
      "security_prices",
      "exchange_rates",
      "holdings",
      "securities",
      "accounts",
      "users",
    ]);
    await dataSource.query(`DELETE FROM currencies WHERE code = 'EUR'`);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('ZAR', 'South African Rand', 'R', 2), ('CAD', 'Canadian Dollar', 'CA$', 2),
              ('USD', 'US Dollar', '$', 2)
       ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    const account = await createTestAccount(dataSource, userId, {
      name: "Coins",
      currencyCode: "ZAR",
    });
    accountId = account.id;
    await dataSource.manager.update(Account, account.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
    });
    const [row] = await dataSource.query(
      `INSERT INTO securities (user_id, symbol, name, security_type, exchange, currency_code)
       VALUES ($1, 'BTC-EUR', 'Bitcoin', 'CRYPTO', 'CRYPTO', 'ZAR') RETURNING id`,
      [userId],
    );
    await dataSource.query(
      `INSERT INTO holdings (account_id, security_id, quantity) VALUES ($1, $2, 1)`,
      [account.id, row.id],
    );
    security = await dataSource.manager.findOneByOrFail(Security, {
      id: row.id,
    });
  });

  async function stored(): Promise<Array<{ source: string }>> {
    return dataSource.query(
      `SELECT TO_CHAR(price_date, 'YYYY-MM-DD') AS date,
              close_price::FLOAT AS close, volume, source
         FROM security_prices WHERE security_id = $1 ORDER BY price_date`,
      [security.id],
    );
  }

  const BACKFILLED = [
    { date: day(3), close: 2000, volume: null, source: "yahoo_finance_fx" },
    { date: day(2), close: 4000, volume: null, source: "yahoo_finance_fx" },
  ];

  it("fills the rate history, then stores the converted bars", async () => {
    await withUserContext(userId, () => prices.backfillSecurity(security));

    expect(dailySeries).toHaveBeenCalledTimes(1);
    const [rate] = await dataSource.query(
      `SELECT COUNT(*)::INT AS n FROM exchange_rates`,
    );
    expect(rate.n).toBe(1);
    const [euro] = await dataSource.query(
      `SELECT is_active FROM currencies WHERE code = 'EUR'`,
    );
    expect(euro.is_active).toBe(false);
    expect(await stored()).toEqual(BACKFILLED);
  });

  it("a quote then the settlement leave one converted row per day", async () => {
    await prices.refreshAllPrices();
    // 210 euros at the rate of the quote's own day.
    expect(await stored()).toEqual([
      expect.objectContaining({
        date: day(2),
        close: 4200,
        source: "yahoo_finance_fx",
      }),
    ]);

    await prices.settleDailyBars();
    expect(await stored()).toEqual(BACKFILLED);
  });

  it("never overwrites a price the user typed", async () => {
    await dataSource.query(
      `INSERT INTO security_prices (security_id, price_date, close_price, source)
       VALUES ($1, $2, 4321, 'manual')`,
      [security.id, day(2)],
    );
    await prices.refreshAllPrices();
    await prices.settleDailyBars();
    expect(await stored()).toEqual([
      BACKFILLED[0],
      { date: day(2), close: 4321, volume: null, source: "manual" },
    ]);
  });

  describe("after an edit of the coin", () => {
    /** A coin recorded in euros: a provider's old price, a typed and an imported one. */
    async function recordedInEuros(): Promise<void> {
      await dataSource.query(
        `INSERT INTO currencies (code, name, symbol, decimal_places)
         VALUES ('EUR', 'Euro', '€', 2) ON CONFLICT DO NOTHING`,
      );
      await dataSource.query(
        `UPDATE securities SET currency_code = 'EUR' WHERE id = $1`,
        [security.id],
      );
      await dataSource.query(
        `INSERT INTO security_prices (security_id, price_date, close_price, source)
         VALUES ($1, $2, 50, 'yahoo_finance'), ($1, $3, 60, 'manual'),
                ($1, $4, 70, 'mny_import')`,
        [security.id, day(900), day(800), day(700)],
      );
    }
    const setCurrency = (currencyCode: string) =>
      withUserContext(userId, async () => {
        await module
          .get(SecuritiesService)
          .update(userId, security.id, { currencyCode });
        await settlePendingPriceWrites();
      });
    const OWN = [
      { date: day(800), close: 60, volume: null, source: "manual" },
      { date: day(700), close: 70, volume: null, source: "mny_import" },
    ];
    const IN_EUROS = [
      { date: day(3), close: 100, volume: "1000", source: "yahoo_finance" },
      { date: day(2), close: 200, volume: "1000", source: "yahoo_finance" },
    ];

    it("replaces every provider price, however old, and keeps the typed and imported ones", async () => {
      await recordedInEuros();
      bars.mockClear();
      await setCurrency("ZAR");
      expect(await stored()).toEqual([...OWN, ...BACKFILLED]);
      // Back to the oldest price deleted, though the coin was never traded.
      expect(bars.mock.calls.flat()).toContain("max");
      await setCurrency("EUR");
      expect(await stored()).toEqual([...OWN, ...IN_EUROS]);
    });

    it("does the same when the edit is undone and redone", async () => {
      await recordedInEuros();
      await setCurrency("ZAR");
      await settlePendingHistoryWrites();
      const history = module.get(ActionHistoryService, { strict: false });

      await withUserContext(userId, () => history.undo(userId));
      await settlePendingPriceWrites();
      expect(await stored()).toEqual([...OWN, ...IN_EUROS]);

      await withUserContext(userId, () => history.redo(userId));
      await settlePendingPriceWrites();
      expect(await stored()).toEqual([...OWN, ...BACKFILLED]);
    });

    it("prices the trade days from the trades when nothing is fetched", async () => {
      await recordedInEuros();
      // Bought in the rand account; the euro row had taken the trade's place.
      await dataSource.query(
        `INSERT INTO investment_transactions
           (user_id, account_id, security_id, action, transaction_date,
            quantity, price, total_amount, exchange_rate)
         VALUES ($1, $2, $3, 'BUY', $4, 1, 1000, 1000, 1),
                ($1, $2, $3, 'BUY', $5, 1, 50, 900, 18)`,
        // The second was priced in euros and settled in rand: no rand price.
        [userId, accountId, security.id, day(900), day(850)],
      );
      await dataSource.query(
        `UPDATE securities SET skip_price_updates = true WHERE id = $1`,
        [security.id],
      );
      await setCurrency("ZAR");
      const bought = {
        date: day(900),
        close: 1000,
        volume: null,
        source: "buy",
      };
      expect(await stored()).toEqual([bought, ...OWN]);

      // The rand trade is no euro price; the other's was entered in euros.
      await setCurrency("EUR");
      expect(await stored()).toEqual([
        { date: day(850), close: 50, volume: null, source: "buy" },
        ...OWN,
      ]);
    });

    it("writes nothing from a job that waited for the edit", async () => {
      await recordedInEuros();
      const loadedBefore = await dataSource.manager.findOneByOrFail(Security, {
        id: security.id,
      });
      const edit = dataSource.createQueryRunner();
      await edit.connect();
      try {
        await edit.startTransaction();
        await edit.query(`SELECT 1 FROM securities WHERE id = $1 FOR UPDATE`, [
          security.id,
        ]);
        await edit.query(
          `UPDATE securities SET currency_code = 'ZAR' WHERE id = $1`,
          [security.id],
        );
        const job = withUserContext(userId, () =>
          prices.backfillSecurity(loadedBefore),
        );
        await waitForLockWait();
        await edit.commitTransaction();
        await job;
      } finally {
        await edit.release();
      }
      expect((await stored()).map((row) => row.source)).toEqual([
        "yahoo_finance",
        "manual",
        "mny_import",
      ]);
    });

    /** Until the job's insert is blocked on the edit's row lock. */
    async function waitForLockWait(): Promise<void> {
      for (let i = 0; i < 100; i++) {
        const [{ n }] = await dataSource.query(
          `SELECT COUNT(*)::INT AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        if (n > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error("the job never waited for the edit");
    }
  });

  it("counts a watched coin's pair currency among those the refresh asks for", async () => {
    await dataSource.query(`DELETE FROM holdings`);
    await withUserContext(userId, () => prices.backfillSecurity(security));
    const chain = module.get(FxProviderChain, { strict: false });
    const latest = jest.spyOn(chain, "latest").mockResolvedValue({
      found: new Map(),
      unanswered: [],
      uncarried: [],
    } as never);

    await module.get(ExchangeRateService, { strict: false }).refreshAllRates();

    const pairs = latest.mock.calls.flatMap(([base, quotes]) =>
      [...(quotes as string[])].map((quote) => [base, quote].sort().join("/")),
    );
    expect(pairs).toContain("EUR/ZAR");
  });
});
