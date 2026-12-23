import { ExactDecimal } from "../domain/exact-decimal";
import {
  redemptionSplit,
  valueBondLot,
  valueBondLotSeries,
} from "./bond-engine";
import {
  compositeTerms,
  fixedTerms,
  inflationData,
  MONTHLY_BENCHMARK,
  monthlyInput,
} from "./monthly-test-terms";
import { compositeRate } from "./rate-resolution";

/**
 * The monthly-compounding primitives against the numbered examples of
 * `docs/specs/us-savings-bonds.md` section 6. Every expected figure is the
 * spec's (the regulation's formula and Treasury's published value), never the
 * engine's output. A quantity is a purchase amount in cents: 2,500 units are
 * one reference amount of 25.00.
 */

const rule = (fixedRate: string) => {
  const { rateRule } = compositeTerms(fixedRate);
  if (rateRule.type !== "FIXED_PLUS_INFLATION_COMPOSITE") {
    throw new Error("expected a composite rule");
  }
  return rateRule;
};
const composite = (fixed: string, inflation: string) =>
  compositeRate(rule(fixed), ExactDecimal.parse(inflation)).toFixed(4);

describe("FIXED_PLUS_INFLATION_COMPOSITE: the rate", () => {
  it("S1: fixed 1.40 %, inflation 2.04 % is 5.51 %", () => {
    expect(composite("0.0140", "0.0204")).toBe("0.0551");
  });

  it("S2: fixed 2.00 %, inflation 0.28 % is 2.57 % (31 CFR 359.14)", () => {
    expect(composite("0.0200", "0.0028")).toBe("0.0257");
  });

  it("S3: deflation deeper than the fixed rate stops at zero", () => {
    expect(composite("0", "-0.0080")).toBe("0.0000");
  });

  it("a negative inflation rate lowers the rate below the fixed rate without flooring it", () => {
    // 0.02 - 0.016 - 0.00016 = 0.00384
    expect(composite("0.0200", "-0.0080")).toBe("0.0038");
  });
});

describe("WHOLE_MONTHS_COMPOUND: a composite-rate lot", () => {
  const january2025 = compositeTerms("0.0120");

  it("S4: bought on the 20th, its periods run from the first of the month", () => {
    const v = valueBondLot(
      monthlyInput(january2025, "2025-01-20", 2500, "2026-12-07"),
    );
    expect(v.rateSchedule[0]).toMatchObject({
      start: "2025-01-01",
      end: "2025-07-01",
      annualRate: "0.0311",
      rateSource: "DERIVED",
      benchmark: {
        benchmarkId: MONTHLY_BENCHMARK,
        observation: "2025-01-01",
        value: "0.0095",
      },
      addend: "0.0120",
    });
    expect(v.rateSchedule.slice(1, 4).map((r) => r.annualRate)).toEqual([
      "0.0408",
      "0.0434",
      "0.0456",
    ]);
    expect(v.maturityDate).toBe("2055-01-01");
    expect(v.currentPeriod).toMatchObject({ index: 4, annualRate: "0.0456" });
    expect(v.nextRateReset).toBe("2027-01-01");
  });

  it("S4: month 23 is worth 26.97 and pays 26.67, the value of month 20", () => {
    const v = valueBondLot(
      monthlyInput(january2025, "2025-01-20", 2500, "2026-12-07"),
    );
    expect(v.grossValue).toBe("26.97");
    expect(v.earlyRedemptionValue).toBe("26.67");
    expect(v.earlyRedemptionRefusal).toBeNull();
    expect(v.accruedInterest).toBe("1.97");
    expect(v.valuationComplete).toBe(true);
  });

  it("the value is the same on every day of a month and steps on the first", () => {
    const days = ["2026-11-30", "2026-12-01", "2026-12-15", "2026-12-31"];
    const { days: _unused, ...input } = {
      ...monthlyInput(january2025, "2025-01-20", 2500, "2026-12-01"),
      days,
    };
    const { asOf: _asOf, ...lotInput } = input;
    const values = valueBondLotSeries({ ...lotInput, days }).map(
      (v) => v.grossValue,
    );
    // Month 22: 26.47 x 1.0228 ^ (4/6) = 26.8707.
    expect(values).toEqual(["26.87", "26.97", "26.97", "26.97"]);
  });

  it("S5: the reference value is prorated to the holding and rounded again", () => {
    const whole = valueBondLot(
      monthlyInput(january2025, "2025-01-02", 1_000_000, "2026-12-07"),
    );
    expect(whole.grossValue).toBe("10788.00");
    expect(whole.earlyRedemptionValue).toBe("10668.00");
    const odd = valueBondLot(
      monthlyInput(january2025, "2025-01-02", 3673, "2026-12-07"),
    );
    // 36.73 x 26.67 / 25 = 39.183564
    expect(odd.earlyRedemptionValue).toBe("39.18");
    // 36.73 x 26.97 / 25 = 39.624324
    expect(odd.grossValue).toBe("39.62");
  });

  it("S6: at 60 months nothing is forfeited", () => {
    const v = valueBondLot(
      monthlyInput(compositeTerms("0"), "2021-12-31", 2500, "2026-12-01"),
    );
    expect(v.grossValue).toBe("31.17");
    expect(v.earlyRedemptionValue).toBe("31.17");
  });

  it("S7: at 59 months the last three months are forfeited", () => {
    const v = valueBondLot(
      monthlyInput(compositeTerms("0"), "2022-01-03", 2500, "2026-12-15"),
    );
    expect(v.grossValue).toBe("31.09");
    expect(v.earlyRedemptionValue).toBe("30.83");
  });

  it("S8: not redeemable before the 12-month anniversary of the first of the month, to the day", () => {
    const terms = compositeTerms("0.0090");
    const before = valueBondLot(
      monthlyInput(terms, "2025-12-30", 2500, "2026-11-30"),
    );
    expect(before.earlyRedemptionRefusal).toBe("TOO_EARLY");
    expect(before.earlyRedemptionValue).toBeNull();
    // The lot still has its value: 25.50 x 1.0213 ^ (5/6).
    expect(before.grossValue).toBe("25.95");
    const first = valueBondLot(
      monthlyInput(terms, "2025-12-30", 2500, "2026-12-01"),
    );
    expect(first.earlyRedemptionRefusal).toBeNull();
    expect(first.earlyRedemptionValue).toBe("25.77");
  });

  it("S9: a period at a zero rate adds nothing", () => {
    const v = valueBondLot(
      monthlyInput(compositeTerms("0"), "2014-11-12", 2500, "2016-01-10"),
    );
    expect(v.rateSchedule.slice(0, 3).map((r) => r.annualRate)).toEqual([
      "0.0148",
      "0.0000",
      "0.0154",
    ]);
    expect(v.grossValue).toBe("25.25");
    expect(v.earlyRedemptionValue).toBe("25.19");
  });

  it("S10: the regulation's book-entry example, 34.59 redeemed in its eighth month", () => {
    const terms = compositeTerms("0.0300", (d) => {
      d.redemption.earliestMonthsAfterPurchase = 6;
    });
    const v = valueBondLot(
      monthlyInput(terms, "2001-05-15", 3459, "2001-12-03"),
    );
    // 25 USD value 25.49, so 101.96 per 100; 0.3459 x 101.96 = 35.267964.
    expect(v.earlyRedemptionValue).toBe("35.27");
  });

  it("the penalty reaches into the period before and stops at the purchase price", () => {
    const terms = compositeTerms("0.0120", (d) => {
      d.redemption.earliestMonthsAfterPurchase = 0;
    });
    const at = (asOf: string) =>
      valueBondLot(monthlyInput(terms, "2025-01-20", 2500, asOf))
        .earlyRedemptionValue;
    // Months 0 to 3 pay the purchase price (the first request is the day after the purchase).
    expect(at("2025-01-21")).toBe("25.00");
    expect(at("2025-04-30")).toBe("25.00");
    // Month 4 pays month 1: 25 x 1.01555 ^ (1/6) = 25.0644.
    expect(at("2025-05-01")).toBe("25.06");
    // Month 7 (period 2) pays month 4 (period 1): 25 x 1.01555 ^ (4/6) = 25.2585.
    expect(at("2025-08-01")).toBe("25.26");
    // Month 9 pays month 6: the rounded value of the first period, 25.39.
    expect(at("2025-10-01")).toBe("25.39");
  });

  it("splits a redemption: the forfeited interest is the deduction (INV-BOND-009)", () => {
    const { asOf: _asOf, ...input } = monthlyInput(
      january2025,
      "2025-01-02",
      1_000_000,
      "2026-12-07",
    );
    const split = redemptionSplit(input, "2026-12-07");
    expect(split).toMatchObject({
      refusal: null,
      principal: "10000.00",
      grossInterest: "788.00",
      deduction: "120.00",
      interest: "668.00",
      principalReturned: "10000.00",
      payout: "10668.00",
    });
    expect(redemptionSplit(input, "2025-06-01").refusal).toBe("TOO_EARLY");
  });

  it("attributes a period's interest to the fixed rate and the benchmark", () => {
    const v = valueBondLot(
      monthlyInput(january2025, "2025-01-20", 2500, "2026-12-07"),
    );
    const first = v.rateSchedule[0];
    // One unit of 0.01: (25.39 - 25.00) / 2,500, of which 0.0120 / 0.0311 is fixed.
    expect(first.interest).toBe("0.0001560000");
    expect(first.fixedPart).toBe("0.0000601929");
    expect(first.benchmarkPart).toBe("0.0000958071");
    expect(first.addendPart).toBe("0.0000000000");
  });
});

describe("WHOLE_MONTHS_COMPOUND: the inflation rate is missing", () => {
  const terms = compositeTerms("0.0120");
  const covered = (through: string) => ({
    benchmarks: new Map([[MONTHLY_BENCHMARK, inflationData(through)]]),
  });

  it("a started period with no rate in force is unknown and says what is missing", () => {
    const v = valueBondLot(
      monthlyInput(
        terms,
        "2025-01-20",
        2500,
        "2027-02-01",
        covered("2026-10-31"),
      ),
    );
    expect(v.grossValue).toBeNull();
    expect(v.earlyRedemptionValue).toBeNull();
    expect(v.earlyRedemptionRefusal).toBe("RATE_UNKNOWN");
    expect(v.missing).toEqual([
      {
        benchmarkId: MONTHLY_BENCHMARK,
        observation: "2027-01-01",
        publisher: "Test publisher",
      },
    ]);
    expect(v.valuationComplete).toBe(false);
  });

  it("the first month of a period with no rate is the period's start value, which only earlier rates decide", () => {
    const v = valueBondLot(
      monthlyInput(
        terms,
        "2025-01-20",
        2500,
        "2027-01-31",
        covered("2026-10-31"),
      ),
    );
    // m = 0: PV(4) = round(26.47 x (1 + 0.0456 / 2)) = 27.07; no interest of period 5 yet.
    expect(v.grossValue).toBe("27.07");
    // Month 24 pays month 21 (period 4): 26.47 x 1.0228 ^ (3/6) = 26.7700.
    expect(v.earlyRedemptionValue).toBe("26.77");
    // The zero the value used is never reported as the period's rate.
    expect(v.rateSchedule[4]).toMatchObject({
      start: "2027-01-01",
      annualRate: null,
      rateSource: null,
      interest: null,
    });
    expect(v.missing).toEqual([
      {
        benchmarkId: MONTHLY_BENCHMARK,
        observation: "2027-01-01",
        publisher: "Test publisher",
      },
    ]);
  });

  it("a period that has not started is projected from the newest rate, never taken as known", () => {
    const v = valueBondLot(
      monthlyInput(
        terms,
        "2025-01-20",
        2500,
        "2026-12-07",
        covered("2026-10-31"),
      ),
    );
    expect(v.grossValue).toBe("26.97");
    expect(v.rateSchedule[4]).toMatchObject({
      rateSource: "PROJECTED",
      // 0.012 + 2 x 0.0167 + 0.012 x 0.0167
      annualRate: "0.0456",
    });
    expect(v.maturityValueKnown).toBeNull();
    expect(v.maturityValueProjected).not.toBeNull();
    expect(v.projectionAssumptions).toEqual([
      {
        benchmarkId: MONTHLY_BENCHMARK,
        value: "0.0167",
        basis: "LATEST_OBSERVATION",
        observation: "2026-05-01",
      },
    ]);
  });

  it("with no benchmark at all nothing is valued", () => {
    const v = valueBondLot(
      monthlyInput(terms, "2025-01-20", 2500, "2025-03-01", {
        benchmarks: new Map(),
      }),
    );
    expect(v.grossValue).toBeNull();
    expect(v.missing).toEqual([
      {
        benchmarkId: MONTHLY_BENCHMARK,
        observation: "2025-01-01",
        publisher: null,
      },
    ]);
  });

  it("an announced rate wins over the benchmark", () => {
    const v = valueBondLot(
      monthlyInput(terms, "2025-01-20", 2500, "2025-03-01", {
        benchmarks: new Map(),
        announcedRates: new Map([[1, "0.0311"]]),
      }),
    );
    expect(v.rateSchedule[0]).toMatchObject({
      annualRate: "0.0311",
      rateSource: "ANNOUNCED",
    });
    // 25 x 1.01555 ^ (2/6) = 25.1289
    expect(v.grossValue).toBe("25.13");
  });
});

describe("WHOLE_MONTHS_COMPOUND: a fixed rate stated for 40 periods with a value floor", () => {
  it("S11: 2.60 %, month 23 is worth 13.13 and pays 13.05", () => {
    const v = valueBondLot(
      monthlyInput(fixedTerms("0.026"), "2025-01-09", 1250, "2026-12-07"),
    );
    expect(v.grossValue).toBe("13.13");
    expect(v.earlyRedemptionValue).toBe("13.05");
    expect(v.rateRule).toMatchObject({
      type: "FIXED",
      annualRate: "0.026",
      validPeriods: 40,
    });
    expect(v.nextRateReset).toBeNull();
  });

  it("the rate of period 41 on is unknown, so the maturity value is", () => {
    const v = valueBondLot(
      monthlyInput(fixedTerms("0.026"), "2025-01-09", 1250, "2026-12-07"),
    );
    expect(v.rateSchedule[39]).toMatchObject({
      annualRate: "0.0260",
      rateSource: "TERMS",
    });
    expect(v.rateSchedule[40]).toMatchObject({
      annualRate: null,
      rateSource: null,
    });
    expect(v.maturityValueKnown).toBeNull();
    expect(v.maturityValueProjected).toBeNull();
    expect(v.projectedCashflows).toEqual([
      expect.objectContaining({ status: "UNKNOWN", amount: null }),
    ]);
  });

  it("S12: 3.40 % reaches 24.45 a month before 20 years and is raised to twice the price at 20", () => {
    const terms = fixedTerms("0.034");
    const before = valueBondLot(
      monthlyInput(terms, "2007-05-21", 1250, "2027-04-30"),
    );
    expect(before.grossValue).toBe("24.45");
    const at = valueBondLot(
      monthlyInput(terms, "2007-05-21", 1250, "2027-05-01", {
        announcedRates: new Map([[41, "0.034"]]),
      }),
    );
    expect(at.grossValue).toBe("25.00");
    // The same on a holding of 1,000.00.
    const lot = valueBondLot(
      monthlyInput(terms, "2007-05-21", 100_000, "2027-05-01", {
        announcedRates: new Map([[41, "0.034"]]),
      }),
    );
    expect(lot.grossValue).toBe("2000.00");
  });

  it("the floor does not lower a value above it, and later periods compound from the raised one", () => {
    const above = valueBondLot(
      monthlyInput(fixedTerms("0.037"), "2006-05-02", 1250, "2026-05-01", {
        announcedRates: new Map([[41, "0.037"]]),
      }),
    );
    expect(above.grossValue).toBe("26.02");
    const later = valueBondLot(
      monthlyInput(fixedTerms("0.034"), "2007-05-21", 1250, "2027-11-01", {
        announcedRates: new Map([
          [41, "0.034"],
          [42, "0.034"],
        ]),
      }),
    );
    // 25.00 x 1.017 = 25.425
    expect(later.grossValue).toBe("25.43");
  });

  it("S13: after 20 years the value is unknown without an announced rate, never the old rate carried on", () => {
    const terms = fixedTerms("0.037");
    const unknown = valueBondLot(
      monthlyInput(terms, "2006-05-02", 1250, "2026-12-07"),
    );
    expect(unknown.grossValue).toBeNull();
    expect(unknown.earlyRedemptionRefusal).toBe("RATE_UNKNOWN");
    expect(unknown.currentPeriod).toMatchObject({
      index: 42,
      annualRate: null,
      rateSource: null,
    });
    const announced = valueBondLot(
      monthlyInput(terms, "2006-05-02", 1250, "2026-12-07", {
        announcedRates: new Map([
          [41, "0.037"],
          [42, "0.037"],
        ]),
      }),
    );
    expect(announced.grossValue).toBe("26.58");
    expect(announced.rateSchedule[41].rateSource).toBe("ANNOUNCED");
  });

  it("S14: 0.10 %, month 59 pays 12.59 and month 60 pays 12.60", () => {
    const terms = fixedTerms("0.001");
    expect(
      valueBondLot(monthlyInput(terms, "2022-01-05", 1250, "2026-12-07"))
        .earlyRedemptionValue,
    ).toBe("12.59");
    expect(
      valueBondLot(monthlyInput(terms, "2021-12-05", 1250, "2026-12-07"))
        .earlyRedemptionValue,
    ).toBe("12.60");
  });

  it("an announced rate inside the stated periods is not read", () => {
    const v = valueBondLot(
      monthlyInput(fixedTerms("0.026"), "2025-01-09", 1250, "2026-12-07", {
        announcedRates: new Map([[1, "0.5"]]),
      }),
    );
    expect(v.rateSchedule[0].annualRate).toBe("0.0260");
  });
});

describe("WHOLE_MONTHS_COMPOUND: maturity", () => {
  // Two half-years at 4 %: 25.00, 25.50, 26.01.
  const terms = compositeTerms("0", (d) => {
    d.schedule.periodCount = 2;
    d.rateRule = { type: "FIXED", annualRate: "0.04" };
    d.redemption.earliestMonthsAfterPurchase = 0;
  });

  it("pays the value of the last period end", () => {
    const open = valueBondLot(
      monthlyInput(terms, "2025-01-20", 250_000, "2025-12-31"),
    );
    expect(open.maturityDate).toBe("2026-01-01");
    expect(open.maturityValueKnown).toBe("2601.00");
    expect(open.knownCashflows).toEqual([
      expect.objectContaining({
        date: "2026-01-01",
        type: "PRINCIPAL",
        amount: "2601.00",
      }),
    ]);
    const matured = valueBondLot(
      monthlyInput(terms, "2025-01-20", 250_000, "2026-03-01"),
    );
    expect(matured.status).toBe("MATURED");
    expect(matured.grossValue).toBe("2601.00");
    expect(matured.accruedInterest).toBe("101.00");
  });

  it("splits the maturity payment into the price and the interest", () => {
    const { asOf: _asOf, ...input } = monthlyInput(
      terms,
      "2025-01-20",
      250_000,
      "2026-01-01",
    );
    expect(redemptionSplit(input, "2026-01-01")).toMatchObject({
      refusal: null,
      principal: "2500.00",
      interest: "101.00",
      deduction: "0.00",
      payout: "2601.00",
      principalReturned: "2500.00",
    });
  });
});

describe("WHOLE_MONTHS_COMPOUND: the interest of a period (spec 3.2)", () => {
  it("is what the rounded value rises by, split into the fixed rate and the rest", () => {
    // PV 25.00, 25.39, 25.91, 26.47, 27.07 per 2,500 units (S4): 0.39, 0.52,
    // 0.56 and 0.60; the fixed part is 0.012 over the period's rate of it.
    const { rateSchedule } = valueBondLot(
      monthlyInput(compositeTerms("0.0120"), "2025-01-20", 2500, "2026-12-07"),
    );
    expect(
      rateSchedule
        .slice(0, 4)
        .map((e) => [e.interest, e.fixedPart, e.benchmarkPart]),
    ).toEqual([
      ["0.0001560000", "0.0000601929", "0.0000958071"],
      ["0.0002080000", "0.0000611765", "0.0001468235"],
      ["0.0002240000", "0.0000619355", "0.0001620645"],
      ["0.0002400000", "0.0000631579", "0.0001768421"],
    ]);
  });

  it("includes the value floor's top-up in the period that reaches it", () => {
    // S12: 24.52 after 40 periods at 3.40 % is raised to 25.00, so the 40
    // periods earn 12.50 per 1,250 units.
    const { rateSchedule } = valueBondLot(
      monthlyInput(fixedTerms("0.0340"), "2007-05-01", 1250, "2027-04-15"),
    );
    const total = rateSchedule
      .slice(0, 40)
      .reduce(
        (sum, e) => sum.add(ExactDecimal.parse(e.interest as string)),
        ExactDecimal.ZERO,
      );
    expect(total.mul(ExactDecimal.fromInt(1250)).toFixed(2)).toBe("12.50");
    expect(rateSchedule[39].fixedPart).toBe(rateSchedule[39].interest);
    expect(rateSchedule[40].interest).toBeNull();
  });
});
