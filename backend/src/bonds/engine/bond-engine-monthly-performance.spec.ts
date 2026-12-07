import { addDaysYMD } from "@/common/date-utils";
import { grossValueSeries, valueBondLotSeries } from "./bond-engine";
import { BenchmarkData } from "../domain/benchmark";
import { valueBondLot } from "./bond-engine";
import {
  compositeTerms,
  fixedTerms,
  MONTHLY_BENCHMARK,
  monthlyInput,
} from "./monthly-test-terms";

// A savings bond is valued per day for the price history and the nightly
// recompute. Its value changes only on the first of a month, so the cost per
// day must not grow with the periods behind it, and the one irrational figure
// (the root of 3.2) must not be computed again for every day.

function daysFrom(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDaysYMD(start, i));
}

function timed(run: () => void): number {
  const started = Date.now();
  run();
  return Date.now() - started;
}

describe("WHOLE_MONTHS_COMPOUND series performance", () => {
  const days = daysFrom("2007-05-20", 7142);

  it.each([
    ["EE, 3.40 %, held since May 2007", fixedTerms("0.034")],
    ["I, fixed 1.20 %, held since May 2007", compositeTerms("0.012")],
  ])(
    "values a 20-year %s over ~7,100 days well inside the bound",
    (_name, terms) => {
      const { asOf: _asOf, ...lot } = monthlyInput(
        terms,
        "2007-05-20",
        100_000,
        "2026-12-07",
      );
      const input = { ...lot, days };
      let gross: readonly unknown[] = [];
      let full: readonly unknown[] = [];
      const elapsed = timed(() => {
        gross = grossValueSeries(input);
        full = valueBondLotSeries(input);
      });
      expect(gross).toHaveLength(days.length);
      expect(full).toHaveLength(days.length);
      // R1's per-day budget (1500 ms for 3,650 days). Recomputing every day's
      // value from the first period, root included, took about 7 s here.
      expect(elapsed).toBeLessThan(3000);
    },
  );
});

describe("WHOLE_MONTHS_COMPOUND memo", () => {
  it("never answers one rate history with another's figures on the same terms", () => {
    const terms = compositeTerms("0.012");
    const flat = (value: string): BenchmarkData => ({
      kind: "STEP",
      publisher: "Test publisher",
      changes: [{ effectiveFrom: "2024-11-01", value }],
      coveredThrough: "2026-12-31",
    });
    const valueWith = (inflation: string) =>
      valueBondLot(
        monthlyInput(terms, "2025-01-20", 2500, "2026-12-07", {
          benchmarks: new Map([[MONTHLY_BENCHMARK, flat(inflation)]]),
        }),
      ).grossValue;
    const low = valueWith("0.0100");
    const high = valueWith("0.0200");
    expect(low).not.toBe(high);
    // Asked again in the other order, each history keeps its own figure.
    expect(valueWith("0.0200")).toBe(high);
    expect(valueWith("0.0100")).toBe(low);
    // The same history on a fresh terms object (no memo) agrees.
    expect(
      valueBondLot(
        monthlyInput(
          compositeTerms("0.012"),
          "2025-01-20",
          2500,
          "2026-12-07",
          {
            benchmarks: new Map([[MONTHLY_BENCHMARK, flat("0.0100")]]),
          },
        ),
      ).grossValue,
    ).toBe(low);
  });
});
