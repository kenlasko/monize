import { FxAggregate } from "../common/fx-aggregate";
import {
  withRealizedResult,
  type RealizedSale,
} from "./income-realized-result";
import type { IncomeVsExpensesResponse } from "./dto";

const response = (): IncomeVsExpensesResponse => ({
  data: [
    {
      period: "2025-01",
      periodStart: "2025-01-01",
      periodEnd: "2025-01-31",
      income: 100,
      expenses: 40,
      net: 60,
    },
  ],
  totals: {
    income: 100,
    expenses: 40,
    net: 60,
    knownIncome: 100,
    knownExpenses: 40,
    knownNet: 60,
  },
  currency: "USD",
  missingCurrencies: [],
  excludedCount: 0,
});

const periods = new Map([
  ["2025-01", { income: FxAggregate.of(100), expenses: FxAggregate.of(40) }],
]);

const sale = (date: string, gain: number | null): RealizedSale => ({
  date,
  gain,
  currency: "USD",
  symbol: "XYZ",
  missingRatePairs: [],
});

const monthOf = (date: string) => date.slice(0, 7);

describe("withRealizedResult (issue #3076)", () => {
  it("rounds a period's total result once, from the unrounded parts", () => {
    // 0.333333 + 0.333333 + 0.333334 = 1.000000; three rounded readings would
    // be 0.33 + 0.33 + 0.33 = 0.99.
    const result = withRealizedResult(
      response(),
      periods,
      [
        sale("2025-01-05", 0.333333),
        sale("2025-01-06", 0.333333),
        sale("2025-01-07", 0.333334),
      ],
      monthOf,
      2,
    );
    expect(result.data[0]).toMatchObject({
      realizedGains: 1,
      realizedLosses: 0,
      totalResult: 61,
    });
    expect(result.realized?.knownTotalResult).toBe(61);
  });

  it("keeps a known sale in the window's totals even when its bar is not drawn", () => {
    const result = withRealizedResult(
      response(),
      periods,
      [sale("2025-01-10", 10), sale("2030-06-01", -3)],
      monthOf,
      2,
    );
    expect(result.data).toHaveLength(1);
    expect(result.realized).toMatchObject({
      gains: 10,
      losses: -3,
      net: 7,
      totalResult: 67,
      unknownCount: 0,
    });
  });

  it("leaves the operating figures exactly as they were", () => {
    const before = response();
    const result = withRealizedResult(
      before,
      periods,
      [sale("2025-01-10", null)],
      monthOf,
      2,
    );
    expect(result.totals).toEqual(before.totals);
    expect(result.data[0]).toMatchObject({
      income: 100,
      expenses: 40,
      net: 60,
    });
    expect(result.realized).toMatchObject({
      gains: null,
      totalResult: null,
      knownTotalResult: 60,
      unknownCount: 1,
      unknownSecurities: ["XYZ"],
    });
  });
});
