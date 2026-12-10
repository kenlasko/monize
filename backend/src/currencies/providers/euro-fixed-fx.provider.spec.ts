import { todayYMD } from "../../common/date-utils";
import {
  EURO_FIXED_RATES,
  EuroFixedFxProvider,
} from "./euro-fixed-fx.provider";
import { FxProviderChain } from "./fx-provider-chain";
import {
  FxObservation,
  FxProviderName,
  FxRateProvider,
} from "./fx-provider.interface";

jest.mock("../../common/date-utils", () => ({
  ...jest.requireActual("../../common/date-utils"),
  todayYMD: jest.fn(() => "2026-12-10"),
}));

const todayMock = todayYMD as jest.MockedFunction<typeof todayYMD>;

/** `docs/specs/euro-legacy-fixed-rates.md`, section 3. */
const REGULATION_RATES: ReadonlyArray<[string, number]> = [
  ["ATS", 13.7603],
  ["BEF", 40.3399],
  ["DEM", 1.95583],
  ["ESP", 166.386],
  ["FIM", 5.94573],
  ["FRF", 6.55957],
  ["IEP", 0.787564],
  ["ITL", 1936.27],
  ["LUF", 40.3399],
  ["NLG", 2.20371],
  ["PTE", 200.482],
];

/** The members that joined after 1999, whose pre-joining history is a market rate (decision 3). */
const LATER_MEMBERS = [
  "GRD",
  "SIT",
  "CYP",
  "MTL",
  "SKK",
  "EEK",
  "LVL",
  "LTL",
  "HRK",
  "BGN",
];

describe("EuroFixedFxProvider", () => {
  let provider: EuroFixedFxProvider;

  beforeEach(() => {
    provider = new EuroFixedFxProvider();
    todayMock.mockReturnValue("2026-12-10");
  });

  it("holds exactly the eleven founding currencies at the legislated rates", () => {
    expect(Object.entries(EURO_FIXED_RATES).sort()).toEqual(
      [...REGULATION_RATES].sort(),
    );
  });

  describe("carries", () => {
    it.each(["EUR", "ATS", "dem", "ITL"])("carries %s", async (code) => {
      expect(await provider.carries(code)).toBe(true);
    });

    it.each(["USD", "CHF", "XEU", ...LATER_MEMBERS])(
      "does not carry %s",
      async (code) => {
        expect(await provider.carries(code)).toBe(false);
      },
    );

    it("claims nothing, so a founding currency against USD still reaches the market providers", () => {
      expect((provider as FxRateProvider).claims).toBeUndefined();
    });
  });

  describe("fetchDailySeries", () => {
    it("answers every weekday in the window at the fixed rate, euro-based, whichever way round it was asked", async () => {
      const expected = ["1998-01-02", "1998-01-05", "1998-01-06"].map(
        (date) => ({ from: "EUR", to: "ATS", date, rate: 13.7603 }),
      );

      expect(
        await provider.fetchDailySeries(
          "ATS",
          "EUR",
          "1998-01-02",
          "1998-01-06",
        ),
      ).toEqual(expected);
      expect(
        await provider.fetchDailySeries(
          "EUR",
          "ATS",
          "1998-01-02",
          "1998-01-06",
        ),
      ).toEqual(expected);
    });

    it("answers before the euro existed and after the currency was withdrawn", async () => {
      const early = await provider.fetchDailySeries(
        "DEM",
        "EUR",
        "1985-03-04",
        "1985-03-04",
      );
      const late = await provider.fetchDailySeries(
        "DEM",
        "EUR",
        "2026-12-07",
        "2026-12-11",
      );

      expect(early).toEqual([
        { from: "EUR", to: "DEM", date: "1985-03-04", rate: 1.95583 },
      ]);
      expect(late.map((point) => point.date)).toEqual([
        "2026-12-07",
        "2026-12-08",
        "2026-12-09",
        "2026-12-10",
      ]);
      expect(late.every((point) => point.rate === 1.95583)).toBe(true);
    });

    it("stops at today, so a window reaching past it stores no future-dated rate", async () => {
      const points = await provider.fetchDailySeries(
        "ATS",
        "EUR",
        "2026-12-09",
        "2026-12-17",
      );

      expect(points.map((point) => point.date)).toEqual([
        "2026-12-09",
        "2026-12-10",
      ]);
      expect(
        await provider.fetchDailySeries(
          "ATS",
          "EUR",
          "2026-12-11",
          "2026-12-17",
        ),
      ).toEqual([]);
    });

    it("a window of only a weekend is answered, with nothing", async () => {
      expect(
        await provider.fetchDailySeries(
          "ATS",
          "EUR",
          "1998-01-03",
          "1998-01-04",
        ),
      ).toEqual([]);
    });

    it.each([
      ["two founding currencies", "ATS", "DEM"],
      ["a founding currency against USD", "ATS", "USD"],
      ["a later member", "HRK", "EUR"],
    ])("answers %s with nothing, never null", async (_label, from, to) => {
      expect(
        await provider.fetchDailySeries(from, to, "1998-01-02", "1998-01-06"),
      ).toEqual([]);
    });

    it("refuses bounds that are not calendar dates", async () => {
      await expect(
        provider.fetchDailySeries("ATS", "EUR", "1998-1-2", "1998-01-06"),
      ).rejects.toThrow("YYYY-MM-DD");
    });
  });

  describe("fetchLatest", () => {
    it("answers each founding quote of a euro base dated today and skips the rest", async () => {
      const found = await provider.fetchLatest("EUR", ["ATS", "USD", "FRF"]);

      expect([...found.entries()]).toEqual([
        ["ATS", { from: "EUR", to: "ATS", date: "2026-12-10", rate: 13.7603 }],
        ["FRF", { from: "EUR", to: "FRF", date: "2026-12-10", rate: 6.55957 }],
      ]);
    });

    it("answers a founding base against the euro, euro-based", async () => {
      const found = await provider.fetchLatest("NLG", ["EUR", "DEM"]);

      expect([...found.entries()]).toEqual([
        ["EUR", { from: "EUR", to: "NLG", date: "2026-12-10", rate: 2.20371 }],
      ]);
    });

    it.each([
      ["a Saturday", "2026-12-12"],
      ["a Sunday", "2026-12-13"],
    ])("on %s dates the rate the Friday before", async (_label, today) => {
      todayMock.mockReturnValue(today);

      const found = await provider.fetchLatest("EUR", ["ITL"]);

      expect(found.get("ITL")?.date).toBe("2026-12-11");
    });
  });

  describe("fetchLive", () => {
    it("answers the fixed rate for a euro pair and null for any other", async () => {
      expect(await provider.fetchLive("ESP", "EUR")).toEqual({
        from: "EUR",
        to: "ESP",
        date: "2026-12-10",
        rate: 166.386,
      });
      expect(await provider.fetchLive("ESP", "USD")).toBeNull();
    });
  });
});

describe("EuroFixedFxProvider in the real chain", () => {
  /** A market provider standing in for Frankfurter: carries everything, answers a fixed series. */
  function market(series: FxObservation[]): jest.Mocked<FxRateProvider> {
    return {
      name: "frankfurter_v2" as FxProviderName,
      source: "frankfurter_v2",
      carries: jest.fn(async (_code: string) => true),
      fetchLatest: jest.fn(
        async (
          _base: string,
          _quotes: readonly string[],
        ): Promise<ReadonlyMap<string, FxObservation> | null> => new Map(),
      ),
      fetchDailySeries: jest.fn(
        async (
          _from: string,
          _to: string,
          _start: string,
          _end: string,
        ): Promise<FxObservation[] | null> => series,
      ),
    };
  }

  const ATS_USD = [
    { from: "ATS", to: "USD", date: "1998-01-02", rate: 0.079069 },
  ];

  it("EUR/ATS is answered by euro_fixed and never reaches the market provider", async () => {
    const next = market([]);
    const chain = new FxProviderChain([new EuroFixedFxProvider(), next]);

    const result = await chain.dailySeries(
      "ATS",
      "EUR",
      "1998-01-02",
      "1998-01-02",
    );

    expect(result).toEqual({
      points: [{ from: "EUR", to: "ATS", date: "1998-01-02", rate: 13.7603 }],
      answered: true,
      carried: true,
      source: "euro_fixed",
    });
    expect(next.fetchDailySeries).not.toHaveBeenCalled();
  });

  it("ATS/USD goes to the market provider", async () => {
    const next = market(ATS_USD);
    const chain = new FxProviderChain([new EuroFixedFxProvider(), next]);

    const result = await chain.dailySeries(
      "ATS",
      "USD",
      "1998-01-02",
      "1998-01-02",
    );

    expect(result.source).toBe("frankfurter_v2");
    expect(result.points).toEqual(ATS_USD);
  });

  it("ATS/DEM is passed on to the market provider's rates", async () => {
    const atsDem = [
      { from: "ATS", to: "DEM", date: "1998-01-02", rate: 0.14214 },
    ];
    const next = market(atsDem);
    const chain = new FxProviderChain([new EuroFixedFxProvider(), next]);

    const result = await chain.dailySeries(
      "ATS",
      "DEM",
      "1998-01-02",
      "1998-01-02",
    );

    expect(result.source).toBe("frankfurter_v2");
    expect(result.points).toEqual(atsDem);
  });

  it("the latest EUR rates split between the two: the founding codes fixed, the rest asked of the market", async () => {
    const next = market([]);
    next.fetchLatest.mockResolvedValue(
      new Map([
        ["USD", { from: "EUR", to: "USD", date: "2026-12-10", rate: 1.05 }],
      ]),
    );
    const chain = new FxProviderChain([new EuroFixedFxProvider(), next]);

    const { found, unanswered, uncarried } = await chain.latest("EUR", [
      "DEM",
      "USD",
    ]);

    expect(found.get("DEM")?.source).toBe("euro_fixed");
    expect(found.get("USD")?.source).toBe("frankfurter_v2");
    expect(next.fetchLatest).toHaveBeenCalledWith("EUR", ["USD"]);
    expect(unanswered).toEqual([]);
    expect(uncarried).toEqual([]);
  });
});
