import { FxConversion } from "../common/fx-conversion";
import { DataSource } from "typeorm";
import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import {
  ConversionGaps,
  RATE_BASIS_GROUP_BY,
  ReportCurrencyService,
  conversionOfRateBasis,
  convertDatedRows,
  ownRateSql,
  rateBasisColumnsSql,
  transactionRateBasis,
  wholeGroups,
} from "./report-currency.service";
import { UserPreference } from "../users/entities/user-preference.entity";
import { Currency } from "../currencies/entities/currency.entity";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import {
  createScopedDbMocks,
  DataSourceMock,
} from "../test-helpers/scoped-db-testing";
import { withRequestSource, withUserContext } from "../common/db/with-context";
import { FixtureRate, rateIndexOf } from "../test-helpers/report-rate-testing";
import { FxAggregate } from "../common/fx-aggregate";
import { conversionAtDate } from "../common/time-series/rate-index.util";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/** A converter's answer as the double it denotes, `null` kept. */
const valueOf = (conversion: FxConversion | null): number | null =>
  conversion === null ? null : conversion.value;

describe("ReportCurrencyService", () => {
  let scopedDataSource: DataSourceMock;
  let service: ReportCurrencyService;
  let userPreferenceRepository: Record<string, jest.Mock>;
  let exchangeRateService: {
    getRateIndex: jest.Mock;
    ensureRatesForDate: jest.Mock;
  };
  let currencyRepository: { find: jest.Mock };

  const mockUserId = "user-1";

  beforeEach(async () => {
    userPreferenceRepository = {
      findOne: jest.fn().mockResolvedValue({ defaultCurrency: "USD" }),
    };

    exchangeRateService = {
      getRateIndex: jest.fn().mockResolvedValue(new Map()),
      ensureRatesForDate: jest.fn().mockResolvedValue(0),
    };
    currencyRepository = { find: jest.fn().mockResolvedValue([]) };

    ({ dataSource: scopedDataSource } = createScopedDbMocks([
      [UserPreference, userPreferenceRepository as never],
      [Currency, currencyRepository as never],
    ]));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReportCurrencyService,
        {
          provide: getRepositoryToken(UserPreference),
          useValue: userPreferenceRepository,
        },
        { provide: ExchangeRateService, useValue: exchangeRateService },
        { provide: DataSource, useValue: scopedDataSource },
      ],
    }).compile();

    service = module.get<ReportCurrencyService>(ReportCurrencyService);
  });

  // ---------------------------------------------------------------------------
  // getReportPlaces (issue #2410)
  // ---------------------------------------------------------------------------
  describe("getReportPlaces", () => {
    it.each([
      ["USD", 2],
      ["JPY", 0],
      ["BHD", 3],
    ])(
      "answers %s at its ISO minor unit, %p, without a read",
      async (code, places) => {
        expect(await service.getReportPlaces(code)).toBe(places);
        expect(currencyRepository.find).not.toHaveBeenCalled();
      },
    );

    it("answers a coin at its own row's places", async () => {
      currencyRepository.find.mockResolvedValue([
        { code: "BTC", decimalPlaces: 8 },
      ]);
      expect(await service.getReportPlaces("BTC")).toBe(8);
      expect(currencyRepository.find).toHaveBeenCalledTimes(1);
    });

    it("answers a code with no row at two places", async () => {
      expect(await service.getReportPlaces("QQQ")).toBe(2);
    });
  });

  // ---------------------------------------------------------------------------
  // getDefaultCurrency
  // ---------------------------------------------------------------------------
  describe("getDefaultCurrency", () => {
    it("returns the user default currency when preference exists", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "EUR",
      });

      const result = await service.getDefaultCurrency(mockUserId);

      expect(result).toBe("EUR");
      expect(userPreferenceRepository.findOne).toHaveBeenCalledWith({
        where: { userId: mockUserId },
      });
    });

    it("returns USD when user preference is null", async () => {
      userPreferenceRepository.findOne.mockResolvedValue(null);

      const result = await service.getDefaultCurrency(mockUserId);

      expect(result).toBe("USD");
    });

    it("returns USD when user preference has no defaultCurrency", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: undefined,
      });

      const result = await service.getDefaultCurrency(mockUserId);

      expect(result).toBe("USD");
    });

    it("returns USD when defaultCurrency is empty string", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "",
      });

      const result = await service.getDefaultCurrency(mockUserId);

      expect(result).toBe("USD");
    });

    it("returns the correct currency for different users", async () => {
      userPreferenceRepository.findOne.mockResolvedValue({
        defaultCurrency: "GBP",
      });

      const result = await service.getDefaultCurrency("user-other");

      expect(result).toBe("GBP");
      expect(userPreferenceRepository.findOne).toHaveBeenCalledWith({
        where: { userId: "user-other" },
      });
    });
  });

  // ---------------------------------------------------------------------------
  // buildConverter (issue #2106: a past row converts at its own date's rate)
  // ---------------------------------------------------------------------------
  describe("buildConverter", () => {
    /** The stored observations `getRateIndex` answers with. */
    const useRates = (rates: FixtureRate[]) => {
      exchangeRateService.getRateIndex.mockResolvedValue(rateIndexOf(rates));
    };

    const EUR_HISTORY: FixtureRate[] = [
      {
        fromCurrency: "EUR",
        toCurrency: "USD",
        rate: "1.05",
        rateDate: "2025-01-10",
      },
      {
        fromCurrency: "EUR",
        toCurrency: "USD",
        rate: "1.15",
        rateDate: "2025-06-02",
      },
    ];

    it("returns a reporting-currency row unchanged and loads no rates", async () => {
      const convert = await service.buildConverter(
        [{ currency_code: "USD", tx_date: null, own_rate: null }],
        "USD",
      );

      expect(valueOf(convert(100, { currency_code: "USD" }))).toBe(100);
      expect(exchangeRateService.getRateIndex).not.toHaveBeenCalled();
    });

    it("converts each row at the rate on its own date, not the latest", async () => {
      useRates(EUR_HISTORY);
      const january = { currency_code: "EUR", tx_date: "2025-01-15" };
      const june = { currency_code: "EUR", tx_date: "2025-06-20" };

      const convert = await service.buildConverter([january, june], "USD");

      // 100 EUR on 2025-01-15 at 1.05, and on 2025-06-20 at 1.15.
      expect(valueOf(convert(100, january))).toBeCloseTo(105, 6);
      expect(valueOf(convert(100, june))).toBeCloseTo(115, 6);
    });

    it("loads the history once, for the span the foreign rows cover", async () => {
      useRates(EUR_HISTORY);

      await service.buildConverter(
        [
          { currency_code: "EUR", tx_date: "2025-06-20" },
          { currency_code: "GBP", tx_date: "2025-01-15" },
          { currency_code: "USD", tx_date: null },
          // Carries its own rate, so needs no history.
          { currency_code: "CAD", tx_date: "2024-01-01", own_rate: "1.35" },
        ],
        "USD",
      );

      expect(exchangeRateService.getRateIndex).toHaveBeenCalledTimes(1);
      const [currencies, ...window] =
        exchangeRateService.getRateIndex.mock.calls[0];
      expect([...currencies].sort()).toEqual(["EUR", "GBP"]);
      expect(window).toEqual(["USD", "2025-01-15", "2025-06-20"]);
    });

    describe("a missing rate is fetched before it is withheld", () => {
      const jan = { currency_code: "EUR", tx_date: "2025-01-15" };
      // A person's request; a job that seeded its own identity has no source.
      const appRequest = <T>(fn: () => T): T =>
        withUserContext("00000000-0000-4000-8000-000000000001", () =>
          withRequestSource("app", fn),
        );

      it("fetches the pair and day, re-reads the index and converts", async () => {
        exchangeRateService.getRateIndex
          .mockResolvedValueOnce(rateIndexOf([]))
          .mockResolvedValueOnce(rateIndexOf(EUR_HISTORY));
        exchangeRateService.ensureRatesForDate.mockResolvedValue(31);

        const convert = await appRequest(() =>
          service.buildConverter([jan], "USD"),
        );

        expect(exchangeRateService.ensureRatesForDate).toHaveBeenCalledWith(
          [{ from: "EUR", to: "USD" }],
          "2025-01-15",
        );
        expect(valueOf(convert(100, jan))).toBeCloseTo(105, 6);
      });

      it("fetches nothing when the stored history answers", async () => {
        useRates(EUR_HISTORY);

        await service.buildConverter([jan], "USD");

        expect(exchangeRateService.ensureRatesForDate).not.toHaveBeenCalled();
      });

      it("withholds, without failing the read, when the provider throws or has nothing", async () => {
        exchangeRateService.ensureRatesForDate.mockRejectedValueOnce(
          new Error("provider down"),
        );
        const convert = await appRequest(() =>
          service.buildConverter([jan], "USD"),
        );
        expect(valueOf(convert(100, jan))).toBeNull();

        exchangeRateService.ensureRatesForDate.mockResolvedValue(0);
        const again = await appRequest(() =>
          service.buildConverter([jan], "USD"),
        );
        expect(again(100, jan)).toBeNull();
        // Nothing stored: the history is not read a second time.
        expect(exchangeRateService.getRateIndex).toHaveBeenCalledTimes(2);
      });

      it("does not call the provider inside a caller's transaction or for an LLM tool or a job", async () => {
        const scoped = jest.requireMock("../common/db/scoped-db");
        scoped.getActiveScopedManager.mockReturnValueOnce({});
        await service.buildConverter([jan], "USD");
        expect(exchangeRateService.ensureRatesForDate).not.toHaveBeenCalled();

        // A job seeding its own identity names no source.
        await withUserContext("00000000-0000-4000-8000-000000000001", () =>
          service.buildConverter([jan], "USD"),
        );
        for (const source of ["mcp", "assistant", "system", "import"]) {
          await withUserContext("00000000-0000-4000-8000-000000000001", () =>
            withRequestSource(source as never, () =>
              service.buildConverter([jan], "USD"),
            ),
          );
        }
        expect(exchangeRateService.ensureRatesForDate).not.toHaveBeenCalled();

        await withUserContext("00000000-0000-4000-8000-000000000001", () =>
          withRequestSource("app", () => service.buildConverter([jan], "USD")),
        );
        expect(exchangeRateService.ensureRatesForDate).toHaveBeenCalledTimes(1);
      });

      it("does not call the provider for a caller that opts out", async () => {
        const convert = await service.buildConverter([jan], "USD", {
          fetchMissing: false,
        });

        expect(exchangeRateService.ensureRatesForDate).not.toHaveBeenCalled();
        expect(valueOf(convert(100, jan))).toBeNull();
      });
    });

    it("answers null for a rate struck after the row's date (INV-FX-001)", async () => {
      useRates(EUR_HISTORY);
      const early = { currency_code: "EUR", tx_date: "2025-01-05" };

      const convert = await service.buildConverter([early], "USD");

      expect(valueOf(convert(100, early))).toBeNull();
    });

    it("converts through a rate stored in the other direction", async () => {
      useRates([
        {
          fromCurrency: "USD",
          toCurrency: "CAD",
          rate: "1.25",
          rateDate: "2025-03-01",
        },
      ]);
      const row = { currency_code: "CAD", tx_date: "2025-03-04" };

      const convert = await service.buildConverter([row], "USD");

      // 125 CAD / 1.25 = 100 USD
      expect(valueOf(convert(125, row))).toBeCloseTo(100, 6);
    });

    it("uses the row's own rate before the market's (INV-FX-002)", async () => {
      useRates([
        {
          fromCurrency: "CAD",
          toCurrency: "USD",
          rate: "0.70",
          rateDate: "2025-03-01",
        },
      ]);
      // 1,350 CAD that settled 1,000 USD at 1.35 CAD per USD.
      const row = {
        currency_code: "CAD",
        tx_date: "2025-03-04",
        own_rate: "1.35",
      };

      const convert = await service.buildConverter([row], "USD");

      expect(valueOf(convert(1350, row))).toBeCloseTo(1000, 6);
      expect(exchangeRateService.getRateIndex).not.toHaveBeenCalled();
    });

    it("answers null, never the input, when no rate exists (INV-FX-001)", async () => {
      useRates([]);
      const row = { currency_code: "JPY", tx_date: "2025-03-04" };

      const convert = await service.buildConverter([row], "USD");

      expect(valueOf(convert(1000, row))).toBeNull();
    });

    it("answers null for a foreign row with no date or no currency", async () => {
      useRates(EUR_HISTORY);

      const convert = await service.buildConverter([], "USD");

      expect(
        valueOf(convert(100, { currency_code: "EUR", tx_date: null })),
      ).toBeNull();
      expect(valueOf(convert(100, { currency_code: "" }))).toBeNull();
    });

    it("converts zero to zero without a rate", async () => {
      useRates([]);
      const row = { currency_code: "JPY", tx_date: "2025-03-04" };

      const convert = await service.buildConverter([row], "USD");

      expect(valueOf(convert(0, row))).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------
  // SQL columns and the entity form of the same rule
  // ---------------------------------------------------------------------------
  describe("rate basis", () => {
    it("selects a date only for a row outside the reporting currency", () => {
      const sql = rateBasisColumnsSql("$5");

      expect(sql).toContain("t.currency_code = $5::text THEN NULL");
      expect(sql).toContain("TO_CHAR(t.transaction_date, 'YYYY-MM-DD')");
      expect(sql).toContain("AS tx_date");
      expect(sql).toContain("AS own_rate");
      expect(RATE_BASIS_GROUP_BY).toBe("tx_date, own_rate");
    });

    it("takes the own rate only when it reaches the reporting currency", () => {
      const sql = ownRateSql("$2", "x");

      expect(sql).toContain("x.original_currency_code = $2::text");
      expect(sql).toContain("x.exchange_rate > 0");
      // A recorded 1:1 is a rate like any other (issue #2344).
      expect(sql).not.toContain("exchange_rate <> 1");
    });

    it("reads a transfer leg's rate off its counterpart ahead of the stored one", () => {
      const rows = ownRateSql("$2", "x", { readerParam: "$1" });
      const lines = ownRateSql("$2", "x", {
        readerParam: "$1",
        splitAlias: "xs",
      });

      expect(rows).toMatch(/^COALESCE\(CASE/);
      expect(rows).toContain('"x".is_transfer');
      expect(rows).toContain('"x".user_id = $1');
      expect(rows).toContain("x.exchange_rate > 0");
      expect(lines).toContain('"xs".transfer_account_id IS NOT NULL');
      expect(rateBasisColumnsSql("$5", "t", { readerParam: "$1" })).toContain(
        '"t".currency_code <> $5::text',
      );
    });

    it("takes a transfer's own rate first, a rate of 1 included", () => {
      const leg = {
        currencyCode: "USD",
        transactionDate: "2026-03-10",
        originalCurrencyCode: "EUR",
        exchangeRate: 1.25,
      };

      expect(
        transactionRateBasis({ ...leg, transferRate: "1.1111" }, "EUR")
          .own_rate,
      ).toBe(1.1111);
      // A transfer that moved at par: a real rate.
      expect(
        transactionRateBasis({ ...leg, transferRate: "1" }, "EUR").own_rate,
      ).toBe(1);
      expect(
        transactionRateBasis({ ...leg, transferRate: null }, "EUR").own_rate,
      ).toBe(1.25);
    });

    it("derives the same basis from a loaded transaction", () => {
      expect(
        transactionRateBasis(
          {
            currencyCode: "CAD",
            transactionDate: "2025-03-04",
            originalCurrencyCode: "USD",
            exchangeRate: 1.35,
          },
          "USD",
        ),
      ).toEqual({
        currency_code: "CAD",
        tx_date: "2025-03-04",
        own_rate: 1.35,
      });
      // A foreign entry recorded at exactly 1:1 settled at 1, not at the
      // market rate (issue #2344): normalizeFxEntry admits no foreign entry
      // without a rate, so the 1 is the one recorded, not the column default.
      expect(
        transactionRateBasis(
          {
            currencyCode: "CAD",
            transactionDate: "2025-03-04",
            originalCurrencyCode: "USD",
            exchangeRate: 1,
          },
          "USD",
        ).own_rate,
      ).toBe(1);
      // The default 1 of a row with no foreign entry is not a rate.
      expect(
        transactionRateBasis(
          {
            currencyCode: "CAD",
            transactionDate: "2025-03-04",
            originalCurrencyCode: null,
            exchangeRate: 1,
          },
          "USD",
        ).own_rate,
      ).toBeNull();
      // A rate into a third currency does not reach the reporting currency.
      expect(
        transactionRateBasis(
          {
            currencyCode: "CAD",
            transactionDate: "2025-03-04",
            originalCurrencyCode: "EUR",
            exchangeRate: 1.5,
          },
          "USD",
        ).own_rate,
      ).toBeNull();
      expect(
        transactionRateBasis(
          { currencyCode: "USD", transactionDate: "2025-03-04" },
          "USD",
        ),
      ).toEqual({ currency_code: "USD", tx_date: null, own_rate: null });
    });
  });

  describe("wholeGroups", () => {
    it("answers null for every part of a group that has one part without a rate", () => {
      const convert = (amount: number, row: { tx_date?: string | null }) =>
        row.tx_date === "2024-01-05" ? null : FxConversion.identity(amount);
      const rows = [
        { currency_code: "EUR", tx_date: "2025-06-20", key: "a" },
        { currency_code: "EUR", tx_date: "2024-01-05", key: "a" },
        { currency_code: "EUR", tx_date: "2025-06-20", key: "b" },
      ];

      const whole = wholeGroups(
        rows,
        convert,
        (row) => row.key,
        () => [1],
      );

      expect(valueOf(whole(10, rows[0]))).toBeNull();
      expect(valueOf(whole(10, rows[2]))).toBe(10);
    });
  });

  // ---------------------------------------------------------------------------
  // ConversionGaps
  // ---------------------------------------------------------------------------
  describe("ConversionGaps", () => {
    it("reports a complete report as zero gaps and keeps the total", () => {
      const gaps = new ConversionGaps();

      expect(gaps.missingCurrencies).toEqual([]);
      expect(gaps.excludedCount).toBe(0);
      expect(gaps.headline(12.5)).toBe(12.5);
    });

    it("counts the day-parts of one aggregate once (issue #2106)", () => {
      const gaps = new ConversionGaps();
      gaps.record("EUR", "groceries|EUR");
      gaps.record("EUR", "groceries|EUR");
      gaps.record("EUR", "dining|EUR");

      expect(gaps.excludedCount).toBe(2);
      expect(gaps.missingCurrencies).toEqual(["EUR"]);
    });

    it("withholds the headline and lists currencies sorted and unique", () => {
      const gaps = new ConversionGaps();
      gaps.record("JPY");
      gaps.record("CHF");
      gaps.record("JPY");

      expect(gaps.missingCurrencies).toEqual(["CHF", "JPY"]);
      expect(gaps.excludedCount).toBe(3);
      expect(gaps.headline(12.5)).toBeNull();
    });
  });

  /**
   * INV-REPORT-005: a divide by a row's own rate or by an inverse observation
   * folds exactly. 22,349,822.5976 / 2.9432616628 is 7,593,556.11499999...,
   * whose double quotient 7593556.114999998 roundMoney's nudge reads .12.
   */
  describe("an exact divide (INV-REPORT-005)", () => {
    const AMOUNT = 22349822.5976;
    const RATE = 2.9432616628;

    it("divides by a row's own rate exactly", () => {
      const conversion = conversionOfRateBasis(
        AMOUNT,
        { currency_code: "EUR", tx_date: "2025-01-15", own_rate: RATE },
        "CAD",
        new Map(),
      );
      expect(conversion).not.toBeNull();
      expect(FxAggregate.of(conversion!).knownSubtotalAt(2)).toBe(7593556.11);
    });

    it("divides by an inverse observation exactly", () => {
      const index = rateIndexOf([
        {
          fromCurrency: "CAD",
          toCurrency: "EUR",
          rate: RATE,
          rateDate: "2025-01-10",
        },
      ]);
      const conversion = conversionAtDate(
        AMOUNT,
        "EUR",
        "CAD",
        "2025-01-15",
        index,
      );
      expect(conversion).not.toBeNull();
      expect(FxAggregate.of(conversion!).knownSubtotalAt(2)).toBe(7593556.11);
    });

    it("folds a dated row at its own rate exactly", async () => {
      const query = jest.fn().mockResolvedValue([]);
      const figures = await convertDatedRows(
        query,
        [
          {
            key: "k",
            currencyCode: "EUR",
            txDate: "2025-01-15",
            originalCurrencyCode: "CAD",
            exchangeRate: RATE,
            amounts: { total: AMOUNT, zero: 0 },
          },
        ],
        "CAD",
        2,
      );
      expect(figures.get("k")).toEqual({ total: 7593556.11, zero: 0 });
      // An own-rate row needs no market history.
      expect(query).not.toHaveBeenCalled();
    });
  });
});
