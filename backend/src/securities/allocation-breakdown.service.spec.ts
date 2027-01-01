import { Logger } from "@nestjs/common";
import { FxConversion } from "../common/fx-conversion";
import { moneyUnits } from "../common/round.util";
import { Account } from "../accounts/entities/account.entity";
import { Holding } from "./entities/holding.entity";
import { Security } from "./entities/security.entity";
import { Currency } from "../currencies/entities/currency.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { AllocationBreakdownService } from "./allocation-breakdown.service";
import { PortfolioCalculationService } from "./portfolio-calculation.service";
import {
  ALLOCATION_VIEWS,
  SectorWeightingService,
} from "./sector-weighting.service";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

const mockPlaces = { current: 2 };
jest.mock("../common/report-figure", () => ({
  ...jest.requireActual("../common/report-figure"),
  reportPlacesOf: jest.fn(async () => mockPlaces.current),
}));

type Weights = { name: string; weight: number }[];
interface Held {
  symbol: string;
  /** The holding's market value, or null for no price. */
  worth: number | null;
  type?: string;
  account?: string;
  exchange?: string;
  currency?: string;
  assets?: Weights;
  countries?: Weights;
}
type Cash = [name: string, balance: number, currency?: string];

/**
 * The real look-through and cash total over rows in memory. EUR converts at 2;
 * no other foreign currency has a rate.
 */
function portfolio(held: Held[], cash: Cash[] = []) {
  const accounts = [
    ...[...new Set(held.map((h) => h.account ?? "Broker"))].map((name) => ({
      id: name,
      name,
      accountSubType: "INVESTMENT_BROKERAGE",
      currencyCode: "USD",
      currentBalance: 0,
    })),
    ...cash.map(([name, currentBalance, currencyCode = "USD"]) => ({
      id: name,
      name,
      accountSubType: "INVESTMENT_CASH",
      currencyCode,
      currentBalance,
    })),
  ];
  const holdings = held.map((h, i) => ({
    id: `h${i}`,
    accountId: h.account ?? "Broker",
    securityId: h.symbol,
    quantity: h.worth === null ? 1 : Math.sign(h.worth),
    security: {
      id: h.symbol,
      symbol: h.symbol,
      name: `${h.symbol} name`,
      securityType: h.type ?? "ETF",
      exchange: h.exchange ?? null,
      currencyCode: h.currency ?? "USD",
      assetWeightings: h.assets ?? null,
      countryWeightings: h.countries ?? null,
    },
  }));
  const { manager, dataSource } = createScopedDbMocks([
    [Security, {}],
    [Holding, { find: jest.fn().mockResolvedValue(holdings) }],
    [Account, { find: jest.fn().mockResolvedValue(accounts) }],
    [Currency, { findOne: jest.fn().mockResolvedValue(null) }],
    [
      UserPreference,
      { findOne: jest.fn().mockResolvedValue({ defaultCurrency: "USD" }) },
    ],
  ]);
  // One price per symbol; a symbol in two accounts is given the same one.
  manager.query.mockResolvedValue(
    held
      .filter((h) => h.worth !== null)
      .map((h) => ({
        security_id: h.symbol,
        close_price: String(Math.abs(h.worth as number)),
      })),
  );
  const calculation = Object.assign(
    Object.create(PortfolioCalculationService.prototype),
    {
      logger: { warn: jest.fn() } as unknown as Logger,
      primeLiveRates: jest.fn().mockResolvedValue(undefined),
      valueBondHoldings: jest.fn().mockResolvedValue(new Map()),
      conversionToDefault: jest.fn(async (amount: number, from: string) =>
        from === "USD"
          ? FxConversion.identity(amount)
          : from === "EUR"
            ? FxConversion.multiply(amount, 2)
            : null,
      ),
    },
  );
  const weightings = new SectorWeightingService(
    dataSource as never,
    {} as never,
    calculation,
  );
  return {
    weightings,
    breakdown: new AllocationBreakdownService(weightings),
  };
}

const read = (
  view: (typeof ALLOCATION_VIEWS)[number],
  ...args: Parameters<typeof portfolio>
) => portfolio(...args).breakdown.getBreakdown("user-1", view);

const rows = (
  slice?: {
    items: { name: string; symbol: string | null; value: number }[];
  } | null,
) => slice?.items.map((i) => [i.symbol ?? i.name, i.value]);

describe("AllocationBreakdownService", () => {
  beforeEach(() => {
    mockPlaces.current = 2;
  });

  const BAL: Held = {
    symbol: "BAL",
    worth: 10000,
    assets: [
      { name: "Stocks", weight: 0.6 },
      { name: "Bonds", weight: 0.35 },
    ],
  };

  it("breaks asset classes into the portions that count (example A)", async () => {
    const result = await read(
      "assetClass",
      [
        BAL,
        { symbol: "STK", worth: 4000, type: "STOCK" },
        { symbol: "EQF", worth: 1000 },
      ],
      [["Chequing", 5000]],
    );

    expect(
      result.slices.map((s) => [s.name, s.value, s.percentage, rows(s)]),
    ).toEqual([
      [
        "Equities",
        10000,
        50,
        [
          ["BAL", 6000],
          ["STK", 4000],
        ],
      ],
      ["Cash", 5000, 25, [["Chequing", 5000]]],
      ["Fixed Income", 3500, 17.5, [["BAL", 3500]]],
    ]);
    expect(result.slices[0]).toMatchObject({
      id: "canonical:equity",
      key: "equity",
    });
    expect(result.slices[0].items[0]).toEqual({
      kind: "security",
      id: "BAL",
      symbol: "BAL",
      name: "BAL name",
      value: 6000,
      fullValue: 10000,
      weightPercent: 60,
      percentageOfSlice: 60,
      percentageOfPortfolio: 30,
      reason: undefined,
    });
    expect(result.unclassified).toMatchObject({
      id: "other",
      value: 1500,
      percentage: 7.5,
      items: [
        { symbol: "EQF", value: 1000, reason: "noBreakdown" },
        { symbol: "BAL", value: 500, reason: "partialBreakdown" },
      ],
    });
    expect(result).toMatchObject({
      currencyCode: "USD",
      totalPortfolioValue: 20000,
      knownSubtotal: 20000,
      undrawnCashDebt: null,
    });
  });

  it("apportions items so they add to the slice (example B)", async () => {
    const third = (symbol: string): Held => ({
      symbol,
      worth: 33.335,
      type: "STOCK",
    });

    const [slice] = (
      await read("assetClass", [third("A"), third("B"), third("C")])
    ).slices;

    expect(slice.value).toBe(100.01);
    expect(slice.items.map((i) => i.value)).toEqual([33.34, 33.34, 33.33]);
  });

  it("notes a net cash debt and draws no slice for it (example C)", async () => {
    const cashEtf: Held = {
      symbol: "CSH",
      worth: 1000,
      assets: [{ name: "Cash", weight: 1 }],
    };

    const byClass = await read("assetClass", [cashEtf], [["Margin", -500]]);
    expect(byClass.slices.map((s) => [s.name, s.value, rows(s)])).toEqual([
      ["Cash", 1000, [["CSH", 1000]]],
    ]);
    expect(byClass).toMatchObject({
      totalPortfolioValue: 1000,
      undrawnCashDebt: 500,
    });

    const bySecurity = await read("security", [cashEtf], [["Margin", -500]]);
    expect(bySecurity.slices.map((s) => s.id)).toEqual(["CSH"]);
    expect(bySecurity.undrawnCashDebt).toBe(500);
  });

  it.each(ALLOCATION_VIEWS)(
    "lists an overdrawn account as a negative row by %s (example D)",
    async (view) => {
      const { slices } = await read(
        view,
        [],
        [
          ["Savings", 10000],
          ["Margin", -2000],
          ["Empty", 0],
        ],
      );

      expect(slices.map((s) => [s.key, s.value, rows(s)])).toEqual([
        [
          "cash",
          8000,
          [
            ["Savings", 10000],
            ["Margin", -2000],
          ],
        ],
      ]);
      expect(slices[0].items[1]).toMatchObject({
        kind: "cashAccount",
        percentageOfSlice: -25,
      });
    },
  );

  it("lists the accounts that hold a security", async () => {
    const { slices } = await read(
      "security",
      [
        { symbol: "XEQ", worth: 600, account: "TFSA - Brokerage" },
        { symbol: "XEQ", worth: 600, account: "RRSP" },
        { symbol: "BND", worth: 300, account: "RRSP" },
      ],
      [["RRSP Cash", 500]],
    );

    expect(slices.map((s) => [s.id, s.symbol, s.name, s.key, s.value])).toEqual(
      [
        ["XEQ", "XEQ", "XEQ name", null, 1200],
        ["cash", null, "Cash", "cash", 500],
        ["BND", "BND", "BND name", null, 300],
      ],
    );
    expect(slices[0].items).toEqual([
      expect.objectContaining({ kind: "account", name: "TFSA", value: 600 }),
      expect.objectContaining({ kind: "account", name: "RRSP", value: 600 }),
    ]);
  });

  it("names an account without a suffix stored in another language", async () => {
    const { slices } = await read("security", [
      { symbol: "XEQ", worth: 600, account: "TFSA - Corretagem" },
    ]);
    expect(slices[0].items).toEqual([
      expect.objectContaining({ kind: "account", name: "TFSA" }),
    ]);
  });

  it("makes one row of a security held twice, with its whole value", async () => {
    const { slices } = await read("assetClass", [
      { ...BAL, account: "TFSA" },
      { ...BAL, account: "RRSP" },
    ]);

    expect(slices[0].items).toEqual([
      expect.objectContaining({
        symbol: "BAL",
        value: 12000,
        fullValue: 20000,
        weightPercent: 60,
      }),
    ]);
  });

  it("adds the weights of two names that mean one class", async () => {
    const { slices } = await read("assetClass", [
      {
        symbol: "MIX",
        worth: 1000,
        assets: [
          { name: "Stocks", weight: 0.3 },
          { name: "Equity", weight: 0.2 },
          { name: "Bonds", weight: 0.5 },
        ],
      },
    ]);

    expect(slices.map((s) => [s.name, rows(s)])).toEqual([
      ["Equities", [["MIX", 500]]],
      ["Fixed Income", [["MIX", 500]]],
    ]);
    expect(slices[0].items[0].weightPercent).toBe(50);
  });

  it("shows the true percentage of a split above 100%", async () => {
    const { slices, unclassified } = await read("assetClass", [
      { symbol: "BIG", worth: 1000, assets: [{ name: "Stocks", weight: 1.2 }] },
    ]);

    expect(slices[0]).toMatchObject({ value: 1200 });
    expect(slices[0].items[0]).toMatchObject({
      value: 1200,
      fullValue: 1000,
      weightPercent: 120,
    });
    expect(unclassified).toBeNull();
  });

  it("leaves no residue row for weights that only add to 1 in decimals", async () => {
    const { unclassified } = await read("assetClass", [
      {
        symbol: "DEC",
        worth: 10000,
        assets: [
          { name: "Stocks", weight: 0.7 },
          { name: "Bonds", weight: 0.2 },
          { name: "Cash", weight: 0.1 },
        ],
      },
    ]);

    expect(unclassified).toBeNull();
  });

  it("keeps the reader's own country and region names apart", async () => {
    const { slices } = await read(
      "country",
      [
        {
          symbol: "FND",
          worth: 1000,
          countries: [
            { name: "Fixed", weight: 0.4 },
            { name: "Global", weight: 0.3 },
            { name: "Canada", weight: 0.2 },
            { name: "Cash", weight: 0.1 },
          ],
        },
        {
          symbol: "GLB",
          worth: 100,
          countries: [{ name: " global ", weight: 1 }],
        },
      ],
      [["Savings", 50]],
    );

    expect(slices.map((s) => [s.id, s.name, s.key, rows(s)])).toEqual([
      ["text:fixed", "Fixed", null, [["FND", 400]]],
      [
        "text:global",
        "Global",
        null,
        [
          ["FND", 300],
          ["GLB", 100],
        ],
      ],
      ["text:canada", "Canada", null, [["FND", 200]]],
      [
        "canonical:cash",
        "Cash",
        "cash",
        [
          ["FND", 100],
          ["Savings", 50],
        ],
      ],
    ]);
  });

  it.each([
    ["assetClass", { type: "ETF" }, "noBreakdown"],
    ["assetClass", { type: "GIC" }, "noBreakdown"],
    [
      "assetClass",
      { type: "ETF", assets: [{ name: "Other", weight: 1 }] },
      "partialBreakdown",
    ],
    ["assetClass", { type: "OPTION" }, "typeHasNoClass"],
    ["country", { type: "ETF" }, "noBreakdown"],
    [
      "country",
      { type: "ETF", countries: [{ name: "Canada", weight: 0.9 }] },
      "partialBreakdown",
    ],
    ["country", { type: "STOCK" }, "noCountryForExchange"],
    ["country", { type: "BOND" }, "typeHasNoCountry"],
    ["country", { type: "GIC" }, "typeHasNoCountry"],
  ] as const)("says why, %s %j: %s", async (view, extra, reason) => {
    const { unclassified } = await read(view, [
      { symbol: "X", worth: 100, ...(extra as Partial<Held>) },
    ]);

    expect(unclassified?.items).toEqual([expect.objectContaining({ reason })]);
  });

  it("nets a short position in a class, and leaves it out by security", async () => {
    const held: Held[] = [
      { symbol: "LNG", worth: 1000, type: "STOCK" },
      { symbol: "SHT", worth: -200, type: "STOCK" },
    ];

    const byClass = await read("assetClass", held);
    expect(byClass.slices.map((s) => [s.value, rows(s)])).toEqual([
      [
        800,
        [
          ["LNG", 1000],
          ["SHT", -200],
        ],
      ],
    ]);
    expect(byClass.slices[0].items[1]).toMatchObject({
      fullValue: -200,
      weightPercent: 100,
    });

    const bySecurity = await read("security", held);
    expect(bySecurity.slices.map((s) => s.id)).toEqual(["LNG"]);
    expect(bySecurity).toMatchObject({
      totalPortfolioValue: 1000,
      knownSubtotal: 1000,
      undrawnSymbols: ["SHT"],
    });
  });

  it("gives no share of a slice that is zero or less", async () => {
    const { slices } = await read("assetClass", [
      { symbol: "SHT", worth: -200, type: "STOCK" },
      { symbol: "BND", worth: 500, type: "BOND" },
    ]);

    expect(slices[1]).toMatchObject({ value: -200 });
    expect(slices[1].items[0].percentageOfSlice).toBeNull();
  });

  it.each(ALLOCATION_VIEWS)(
    "withholds the total by %s when a part is unknown",
    async (view) => {
      const result = await read(
        view,
        [
          { symbol: "OK", worth: 100, type: "STOCK" },
          { symbol: "NOP", worth: null, type: "STOCK" },
          { symbol: "GBX", worth: 100, type: "STOCK", currency: "GBP" },
        ],
        [["Yen", 100, "JPY"]],
      );

      expect(result).toMatchObject({
        totalPortfolioValue: null,
        knownSubtotal: 100,
        valuationComplete: false,
        unpricedSymbols: ["NOP"],
        missingRatePairs: ["GBP->USD", "JPY->USD"],
      });
      expect(JSON.stringify(result.slices)).not.toMatch(/NOP|GBX|Yen/);
    },
  );

  it.each(ALLOCATION_VIEWS)(
    "is empty, not unknown, for an empty portfolio by %s",
    async (view) => {
      await expect(read(view, [])).resolves.toMatchObject({
        by: view,
        currencyCode: "USD",
        totalPortfolioValue: 0,
        valuationComplete: true,
        slices: [],
        unclassified: null,
      });
    },
  );

  it.each([0, 2, 3])(
    "adds up at %i decimals for any mix, and matches the charts",
    async (places) => {
      mockPlaces.current = places;
      // A fixed linear congruential sequence, so a failure repeats.
      let seed = 42 + places;
      const random = () => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return seed / 2147483648;
      };
      const names = ["Stocks", "Bonds", "Fixed", "Global", "Cash", "Other"];
      const weights = () => {
        const picked = names.filter(() => random() > 0.5);
        return picked.map((name) => ({
          name,
          weight: random() / Math.max(picked.length - 0.5, 1),
        }));
      };
      const units = (value: number) => moneyUnits(value, places);

      for (let round = 0; round < 40; round += 1) {
        const held: Held[] = Array.from({ length: 12 }, (_, i) => ({
          symbol: `S${i}`,
          worth: (random() - 0.1) * 5000,
          type: ["ETF", "STOCK", "BOND", "GIC", "OPTION"][
            Math.floor(random() * 5)
          ],
          currency: random() > 0.5 ? "USD" : "EUR",
          exchange: random() > 0.5 ? "TSX" : undefined,
          assets: weights(),
          countries: weights(),
        }));
        const cash: Cash[] = [
          ["C1", (random() - 0.3) * 3000],
          ["C2", (random() - 0.3) * 3000, "EUR"],
        ];
        const { weightings, breakdown } = portfolio(held, cash);

        for (const view of ALLOCATION_VIEWS) {
          const result = await breakdown.getBreakdown("user-1", view);
          for (const slice of [
            ...result.slices,
            ...(result.unclassified ? [result.unclassified] : []),
          ]) {
            expect(
              slice.items.reduce((sum, i) => sum + units(i.value), 0),
            ).toBe(units(slice.value));
          }
          if (view === "security") continue;
          const chart =
            view === "country"
              ? await weightings.getCountryWeightings("user-1")
              : await weightings.getAssetClassWeightings("user-1");
          expect(
            result.slices.map((s) => [s.id, s.value, s.percentage]),
          ).toEqual(chart.items.map((i) => [i.id, i.totalValue, i.percentage]));
          expect(result.unclassified?.value ?? 0).toBe(chart.unclassifiedValue);
        }
      }
    },
  );
});
