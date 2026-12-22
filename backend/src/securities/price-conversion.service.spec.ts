import { indexRateRows } from "../common/time-series/rate-index.util";
import { PriceConversionService } from "./price-conversion.service";

const PAIR = { from: "USD", to: "ZAR" };

const bar = (date: string, close: number) => ({
  date: new Date(`${date}T00:00:00.000Z`),
  open: close,
  high: close,
  low: close,
  close,
  adjClose: close,
  volume: 1000,
});

const rates = (...rows: Array<[string, number]>) =>
  indexRateRows(
    rows.map(([rate_date, rate]) => ({
      from_currency: "USD",
      to_currency: "ZAR",
      rate,
      rate_date,
    })),
    "2026-12-22",
  );

describe("PriceConversionService", () => {
  let exchangeRates: Record<string, jest.Mock>;
  let currencies: { ensureCatalogCurrency: jest.Mock };
  let service: PriceConversionService;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date("2026-12-22T12:00:00Z"));
    exchangeRates = {
      getLiveRate: jest.fn().mockResolvedValue(17.8243),
      getRateForDate: jest.fn().mockResolvedValue(17.6622),
      getRateIndex: jest.fn(),
      ensureRatesForSpan: jest.fn().mockResolvedValue(0),
    };
    currencies = { ensureCatalogCurrency: jest.fn() };
    service = new PriceConversionService(
      exchangeRates as never,
      currencies as never,
    );
  });

  afterEach(() => jest.useRealTimers());

  /** `docs/specs/crypto-price-conversion.md` section 5. */
  describe("the specified figures", () => {
    it.each([
      [57.19, 1019.371717],
      [45179.61, 805294.922523],
    ])("a quote of %d today is stored as %d", async (price, stored) => {
      const quote = await service.convertQuote(
        PAIR,
        { symbol: "X", regularMarketPrice: price, regularMarketVolume: 9 },
        "2026-12-22",
        new Map(),
      );
      expect(quote).toMatchObject({
        regularMarketPrice: stored,
        regularMarketVolume: undefined,
        currencyCode: "ZAR",
      });
      expect(exchangeRates.getRateForDate).not.toHaveBeenCalled();
    });

    it("a Saturday bar takes Friday's rate, never Monday's", async () => {
      exchangeRates.getRateIndex.mockResolvedValue(
        rates(["2026-12-18", 17.6622], ["2026-12-21", 99]),
      );
      const { prices, missingDates } = await service.convertSeries(PAIR, [
        bar("2026-12-19", 47046.8398),
      ]);
      expect(prices).toEqual([
        {
          date: new Date("2026-12-19T00:00:00.000Z"),
          open: 830950.69391556,
          high: 830950.69391556,
          low: 830950.69391556,
          close: 830950.69391556,
          adjClose: 830950.69391556,
          volume: null,
        },
      ]);
      expect(missingDates).toEqual([]);
      expect(exchangeRates.ensureRatesForSpan).not.toHaveBeenCalled();
    });
  });

  it("converts an earlier quote at its own day's rate", async () => {
    const quote = await service.convertQuote(
      PAIR,
      { symbol: "X", regularMarketPrice: 100 },
      "2026-12-19",
      new Map(),
    );
    expect(quote?.regularMarketPrice).toBe(1766.22);
    expect(exchangeRates.getRateForDate).toHaveBeenCalledWith(
      "USD",
      "ZAR",
      "2026-12-19",
    );
    expect(exchangeRates.getLiveRate).not.toHaveBeenCalled();
  });

  it("answers null, never the price unconverted, without a rate", async () => {
    exchangeRates.getLiveRate.mockResolvedValue(null);
    await expect(
      service.convertQuote(
        PAIR,
        { symbol: "X", regularMarketPrice: 100 },
        "2026-12-22",
        new Map(),
      ),
    ).resolves.toBeNull();
  });

  it("fills a thin rate history before converting, with the currency ensured", async () => {
    exchangeRates.getRateIndex
      .mockResolvedValueOnce(rates(["2026-11-20", 10]))
      .mockResolvedValueOnce(rates(["2026-11-20", 10], ["2026-12-18", 18]));
    exchangeRates.ensureRatesForSpan.mockResolvedValue(1);

    const { prices } = await service.convertSeries(PAIR, [
      bar("2026-12-18", 100),
    ]);

    // A 28-day-old rate is admissible, but the fill found a better one first.
    expect(prices[0].close).toBe(1800);
    expect(currencies.ensureCatalogCurrency).toHaveBeenCalledWith("USD");
    expect(exchangeRates.ensureRatesForSpan).toHaveBeenCalledWith(
      "USD",
      "ZAR",
      "2026-12-04",
      "2026-12-18",
    );
  });

  it.each([
    ["asks for a gap longer than a market closure", "2026-12-08", 1],
    ["asks for nothing over a long weekend", "2026-12-14", 0],
  ])("%s", async (_name, newest, asked) => {
    exchangeRates.getRateIndex.mockResolvedValue(rates([newest, 18]));
    await service.convertSeries(PAIR, [bar("2026-12-18", 100)]);
    expect(exchangeRates.ensureRatesForSpan).toHaveBeenCalledTimes(asked);
  });

  it("drops only the days without a rate, and names them", async () => {
    exchangeRates.getRateIndex.mockResolvedValue(rates(["2026-12-18", 18]));
    const { prices, missingDates } = await service.convertSeries(PAIR, [
      bar("2026-12-18", 100),
      bar("2026-12-17", 100),
      bar("2026-12-16", 100),
    ]);
    expect(prices.map((p) => p.close)).toEqual([1800]);
    expect(missingDates).toEqual(["2026-12-16", "2026-12-17"]);
  });

  it("still converts what it can when the rate fetch throws", async () => {
    exchangeRates.getRateIndex.mockResolvedValue(rates(["2026-12-01", 18]));
    exchangeRates.ensureRatesForSpan.mockRejectedValue(new Error("down"));
    const { prices } = await service.convertSeries(PAIR, [
      bar("2026-12-18", 100),
    ]);
    expect(prices[0].close).toBe(1800);
  });
});
