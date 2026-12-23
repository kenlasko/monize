import { lotInput } from "./adapters/pl/pl-test-input";
import { BenchmarkData } from "./domain/benchmark";
import { ExactDecimal } from "./domain/exact-decimal";
import { scenarioOf } from "./bond-scenarios";
import { BondEngineInput, valueBondLot } from "./engine/bond-engine";
import {
  compositeTerms,
  MONTHLY_BENCHMARK,
  monthlyInput,
} from "./engine/monthly-test-terms";

const CPI = "PL_CPI_GUS_YOY";
const NBP = "PL_NBP_REFERENCE";

const cpi = (...entries: [string, string][]) =>
  new Map<string, BenchmarkData>([
    [CPI, { kind: "MONTHLY", publisher: "GUS", values: new Map(entries) }],
  ]);

function lot(
  name: "edo1036" | "ror1027",
  purchase: string,
  asOf: string,
  quantity: number,
  overrides: Partial<BondEngineInput> = {},
) {
  return valueBondLot(
    lotInput(name, purchase, asOf, {
      lot: { purchaseDate: purchase, quantity },
      ...overrides,
    }),
  );
}

const sum = (...figures: (string | null)[]) =>
  figures
    .reduce(
      (total, f) => total.add(ExactDecimal.parse(f as string)),
      ExactDecimal.ZERO,
    )
    .toFixed(2);

// Every expected value below was computed with Python fractions (exact
// rationals, half-up rounding), never with the engine.
describe("scenarioOf (spec 13.3)", () => {
  it("a coupon bond's interest is the coupons as paid, rounded per bond", () => {
    // ROR1027, 1000 bonds, scenario 5.75% for every month after the first (4.00%).
    // Coupon 100 * r / 12: 0.33 for month 1, 0.48 for each of the 11 others,
    // although the exact accrual is 0.3333 and 0.4792.
    const valuation = lot("ror1027", "2026-10-15", "2026-10-15", 1000, {
      projection: new Map([[NBP, "0.0575"]]),
    });
    const s = scenarioOf("0.0575", [valuation], 2);
    expect(s).toMatchObject({
      fixedInterest: "330.00",
      benchmarkInterest: "5270.83",
      addendInterest: "9.17",
      announcedInterest: "0.00",
      totalInterest: "5610.00",
      maturityValue: "100480.00",
    });
  });

  it("rounds each part once per lot, and the total is the sum of the rounded parts", () => {
    // EDO1036, 10 and 3 bonds, scenario 1.20%. Parts per lot (10 | 3):
    // fixed 53.50 | 16.05, benchmark 129.48 | 38.84, addend 215.80 | 64.74.
    // Rounding the total once for all 13 bonds would give 518.42 and rounding it
    // per bond 518.44; the rounded parts add to 518.41.
    const projection = new Map([[CPI, "0.0120"]]);
    const lots = [10, 3].map((q) =>
      lot("edo1036", "2026-10-01", "2026-10-01", q, { projection }),
    );
    const s = scenarioOf("0.0120", lots, 2);
    expect(s).toMatchObject({
      fixedInterest: "69.55",
      benchmarkInterest: "168.32",
      addendInterest: "280.54",
      announcedInterest: "0.00",
      totalInterest: "518.41",
    });
    expect(sum(s.fixedInterest, s.benchmarkInterest, s.addendInterest)).toBe(
      s.totalInterest,
    );
  });

  it.each([
    [1, "5.35", "4.54", "21.24", "31.13"],
    [7, "37.45", "31.77", "148.65", "217.87"],
  ])(
    "the parts of %i bonds with a derived period sum to the total (audit idx 36)",
    (quantity, fixed, benchmark, addend, total) => {
      // 2027-08 stored at 3.40% (period 2 = 5.40%), scenario 0.10% after it.
      const valuation = lot("edo1036", "2026-10-01", "2027-10-16", quantity, {
        benchmarks: cpi(["2027-08", "0.0340"]),
        projection: new Map([[CPI, "0.0010"]]),
      });
      const s = scenarioOf("0.0010", [valuation], 2);
      expect(s).toMatchObject({
        fixedInterest: fixed,
        benchmarkInterest: benchmark,
        addendInterest: addend,
        totalInterest: total,
      });
      expect(sum(s.fixedInterest, s.benchmarkInterest, s.addendInterest)).toBe(
        s.totalInterest,
      );
    },
  );

  it("every period's parts add exactly to its interest", () => {
    const valuation = lot("edo1036", "2026-10-01", "2027-10-16", 1, {
      benchmarks: cpi(["2027-08", "0.0340"]),
      projection: new Map([[CPI, "0.0010"]]),
    });
    for (const entry of valuation.rateSchedule) {
      const parts = ExactDecimal.parse(entry.fixedPart!)
        .add(ExactDecimal.parse(entry.benchmarkPart!))
        .add(ExactDecimal.parse(entry.addendPart!))
        .add(ExactDecimal.parse(entry.announcedPart!));
      expect(parts.toFixed(10)).toBe(entry.interest);
    }
  });

  describe("a savings bond: the total is the maturity value less the price", () => {
    // Fixed 1.20%, bought January 2025: five known periods (the fifth starts in
    // January 2027, inside the rate announced in November), then the scenario.
    const savingsLot = (quantity: number, value: string) =>
      valueBondLot(
        monthlyInput(
          compositeTerms("0.0120"),
          "2025-01-20",
          quantity,
          "2026-12-07",
          { projection: new Map([[MONTHLY_BENCHMARK, value]]) },
        ),
      );

    /** The benchmark observed for the first period alone. */
    const observedOnce = (value: string) =>
      new Map<string, BenchmarkData>([
        [
          MONTHLY_BENCHMARK,
          {
            kind: "STEP",
            publisher: "Test publisher",
            changes: [{ effectiveFrom: "2024-11-01", value }],
            coveredThrough: "2025-04-30",
          },
        ],
      ]);

    it.each([
      // 1,000.00: the unrounded accruals would add to 2064.52, 5006.22, 21606.51.
      [100_000, "0.0125", "3065.20", "2065.20", "661.36", "1403.84"],
      [100_000, "0.0250", "6006.00", "5006.00", "973.91", "4032.09"],
      [100_000, "0.0500", "22607.20", "21607.20", "2321.99", "19285.21"],
      // 36.22: the benchmark part rounded on its own is 146.04, a cent short.
      [3_622, "0.0250", "217.54", "181.32", "35.27", "146.05"],
      [5_001, "0.0250", "300.36", "250.35", "48.71", "201.64"],
    ])(
      "%i units at %s",
      (quantity, value, maturity, total, fixed, benchmark) => {
        const s = scenarioOf(value, [savingsLot(quantity, value)], 2);
        expect(s).toMatchObject({
          maturityValue: maturity,
          totalInterest: total,
          fixedInterest: fixed,
          benchmarkInterest: benchmark,
          addendInterest: "0.00",
          announcedInterest: "0.00",
        });
      },
    );

    it("holds over several purchases, each rounded on its own", () => {
      const lots = [3_622, 5_001].map((q) => savingsLot(q, "0.0250"));
      expect(scenarioOf("0.0250", lots, 2)).toMatchObject({
        maturityValue: "517.90",
        totalInterest: "431.67",
        fixedInterest: "83.98",
        benchmarkInterest: "347.69",
      });
    });

    it.each([
      ["0", "14316.00", "4316.00"],
      ["-0.0040", "11240.00", "1240.00"],
    ])(
      "says nothing came from inflation at %s, whatever the rounding",
      (value, maturityValue, totalInterest) => {
        // The first period observed at the value, every later one assumed at it.
        const lot = valueBondLot(
          monthlyInput(
            compositeTerms("0.0120"),
            "2025-01-20",
            1_000_000,
            "2025-01-20",
            {
              benchmarks: observedOnce(value),
              projection: new Map([[MONTHLY_BENCHMARK, value]]),
            },
          ),
        );
        expect(scenarioOf(value, [lot], 2)).toMatchObject({
          maturityValue,
          totalInterest,
          fixedInterest: totalInterest,
          benchmarkInterest: "0.00",
        });
      },
    );

    it("caps the announced part when it and the fixed part both round up", () => {
      // 0.335 fixed and 0.335 announced of 0.67: 0.34 each would add to 0.68.
      const known = savingsLot(1, "0.0250");
      const entry = {
        ...known.rateSchedule[0],
        benchmarkPart: "0.0000000000",
        addendPart: "0.0000000000",
      };
      const lot = {
        ...known,
        rateSchedule: [
          {
            ...entry,
            interest: "0.3350000000",
            fixedPart: "0.3350000000",
            announcedPart: "0.0000000000",
          },
          {
            ...entry,
            interest: "0.3350000000",
            fixedPart: "0.0000000000",
            announcedPart: "0.3350000000",
          },
        ],
      };
      expect(scenarioOf("0", [lot], 2)).toMatchObject({
        totalInterest: "0.67",
        fixedInterest: "0.34",
        announcedInterest: "0.33",
        benchmarkInterest: "0.00",
      });
    });

    it("holds with an announced period, the engine's own figures", () => {
      // 25.34 at no inflation, period 2 announced at 3.00%: 10.875928 fixed and
      // 0.385168 announced, which rounded alone would add to 11.27.
      const lot = valueBondLot(
        monthlyInput(
          compositeTerms("0.0120"),
          "2025-01-20",
          2_534,
          "2025-01-20",
          {
            announcedRates: new Map([[2, "0.0300"]]),
            benchmarks: observedOnce("0"),
            projection: new Map([[MONTHLY_BENCHMARK, "0"]]),
          },
        ),
      );
      expect(scenarioOf("0", [lot], 2)).toMatchObject({
        maturityValue: "36.60",
        totalInterest: "11.26",
        fixedInterest: "10.88",
        announcedInterest: "0.38",
        benchmarkInterest: "0.00",
      });
    });

    it("is null when a period's rate is unknown", () => {
      const lot = valueBondLot(
        monthlyInput(
          compositeTerms("0.0120"),
          "2025-01-20",
          2_500,
          "2026-12-07",
          { benchmarks: new Map() },
        ),
      );
      expect(scenarioOf("0.0250", [lot], 2)).toMatchObject({
        maturityValue: null,
        totalInterest: null,
        benchmarkInterest: null,
      });
    });
  });

  it("is null for every figure when a lot has an unknown period", () => {
    const valuation = lot("edo1036", "2026-10-01", "2026-10-10", 1);
    expect(scenarioOf("0.0100", [valuation], 2)).toMatchObject({
      totalInterest: null,
      fixedInterest: null,
      benchmarkInterest: null,
      addendInterest: null,
      announcedInterest: null,
    });
  });
});
