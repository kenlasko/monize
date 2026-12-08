import { ManifestName, manifestDocument } from "../adapters/pl/pl-test-input";
import { compositeDocument, fixedDocument } from "../engine/monthly-test-terms";
import {
  BondTermsError,
  isMonthlyCompound,
  parseBondTerms,
  periodBenchmarkRuleOf,
  rateBenchmarkIdOf,
  benchmarkRuleOf,
} from "./bond-terms";
import { benchmarkReadsOf } from "./benchmark-reads";
import { lotStartOf } from "./bond-schedule";

type Doc = Record<string, any>;

function refusalOf(doc: Doc): BondTermsError {
  try {
    parseBondTerms(doc);
  } catch (error) {
    expect(error).toBeInstanceOf(BondTermsError);
    return error as BondTermsError;
  }
  throw new Error("expected parseBondTerms to throw");
}

const composite = (change: (d: Doc) => void = () => undefined): Doc => {
  const doc = compositeDocument("0.0120");
  change(doc);
  return doc;
};
const fixed = (change: (d: Doc) => void = () => undefined): Doc => {
  const doc = fixedDocument("0.026");
  change(doc);
  return doc;
};

describe("parseBondTerms: the monthly-compounding primitives", () => {
  it("parses a composite-rate document to what it states", () => {
    const doc = composite();
    const terms = parseBondTerms(doc);
    expect(terms.rateRule).toStrictEqual(doc.rateRule);
    expect(terms.redemption).toStrictEqual(doc.redemption);
    expect(terms.schedule).toStrictEqual(doc.schedule);
    expect(terms.accrual).toStrictEqual({ type: "WHOLE_MONTHS_COMPOUND" });
    expect("valueFloor" in terms).toBe(false);
    expect(isMonthlyCompound(terms)).toBe(true);
  });

  it("parses a fixed rate with validPeriods and a value floor", () => {
    const doc = fixed();
    const terms = parseBondTerms(doc);
    expect(terms.rateRule).toStrictEqual({
      type: "FIXED",
      annualRate: "0.026",
      validPeriods: 40,
    });
    expect(terms.valueFloor).toStrictEqual(doc.valueFloor);
  });

  it("names the composite rule's benchmark as a rate the terms read", () => {
    const terms = parseBondTerms(composite());
    expect(rateBenchmarkIdOf(terms.rateRule)).toBe(
      terms.rateRule.type === "FIXED_PLUS_INFLATION_COMPOSITE"
        ? terms.rateRule.benchmarkId
        : null,
    );
    expect(periodBenchmarkRuleOf(terms.rateRule)).toBe(terms.rateRule);
    // It has no observation rule of its own: not a `BenchmarkRule`.
    expect(benchmarkRuleOf(terms.rateRule)).toBeNull();
    expect(benchmarkReadsOf(terms)).toEqual([
      expect.objectContaining({ role: "RATE", unit: "RATE_FRACTION" }),
    ]);
    expect(periodBenchmarkRuleOf(parseBondTerms(fixed()).rateRule)).toBeNull();
  });

  describe("a document stored before the change (INV-BOND-001)", () => {
    const names: ManifestName[] = ["tos1029", "edo1036", "coi1030", "ots0127"];
    it.each(names)("%s parses with none of the new fields", (name) => {
      const doc = manifestDocument(name);
      const terms = parseBondTerms(doc);
      expect(terms.rateRule).toStrictEqual(doc.rateRule);
      expect(terms.redemption).toStrictEqual(doc.redemption);
      expect("valueFloor" in terms).toBe(false);
      expect(isMonthlyCompound(terms)).toBe(false);
      if (terms.rateRule.type === "FIXED") {
        expect(Object.keys(terms.rateRule).sort()).toEqual([
          "annualRate",
          "type",
        ]);
      }
      if (terms.redemption.type === "ON_DEMAND") {
        expect("earliestMonthsAfterPurchase" in terms.redemption).toBe(false);
      }
    });
  });

  describe("refusals of a field", () => {
    it.each([
      [
        "an unknown field of the composite rule",
        (d: Doc) => (d.rateRule.margin = "0.01"),
        "terms.rateRule.margin",
      ],
      [
        "a number for the fixed rate",
        (d: Doc) => (d.rateRule.fixedRate = 0.012),
        "terms.rateRule.fixedRate",
      ],
      [
        "a negative fixed rate",
        (d: Doc) => (d.rateRule.fixedRate = "-0.01"),
        "terms.rateRule.fixedRate",
      ],
      [
        "a missing benchmark",
        (d: Doc) => delete d.rateRule.benchmarkId,
        "terms.rateRule.benchmarkId",
      ],
      [
        "too many rate decimals",
        (d: Doc) => (d.rateRule.rateDecimals = 11),
        "terms.rateRule.rateDecimals",
      ],
      [
        "a fractional rateDecimals",
        (d: Doc) => (d.rateRule.rateDecimals = 1.5),
        "terms.rateRule.rateDecimals",
      ],
      [
        "an unknown rollDay",
        (d: Doc) => (d.schedule.rollDay = "LAST_OF_MONTH"),
        "terms.schedule.rollDay",
      ],
      [
        "a negative month window",
        (d: Doc) => (d.redemption.earliestMonthsAfterPurchase = -1),
        "terms.redemption.earliestMonthsAfterPurchase",
      ],
      [
        "a penalty of no months",
        (d: Doc) => (d.redemption.penalties[0].months = 0),
        "terms.redemption.penalties[0].months",
      ],
      [
        "a penalty with an unknown field",
        (d: Doc) => (d.redemption.penalties[0].amount = "1"),
        "terms.redemption.penalties[0].amount",
      ],
      [
        "a penalty without its end",
        (d: Doc) => delete d.redemption.penalties[0].untilMonthsAfterPurchase,
        "terms.redemption.penalties[0].untilMonthsAfterPurchase",
      ],
    ])("%s", (_name, change, path) => {
      expect(refusalOf(composite(change)).field).toBe(path);
    });

    it.each([
      [
        "validPeriods of zero",
        (d: Doc) => (d.rateRule.validPeriods = 0),
        "terms.rateRule.validPeriods",
      ],
      [
        "validPeriods as a string",
        (d: Doc) => (d.rateRule.validPeriods = "40"),
        "terms.rateRule.validPeriods",
      ],
      [
        "an unknown floor type",
        (d: Doc) => (d.valueFloor.type = "FACE_VALUE"),
        "terms.valueFloor.type",
      ],
      [
        "a floor multiple of zero",
        (d: Doc) => (d.valueFloor.multiple = "0"),
        "terms.valueFloor.multiple",
      ],
      [
        "a floor multiple as a number",
        (d: Doc) => (d.valueFloor.multiple = 2),
        "terms.valueFloor.multiple",
      ],
      [
        "a floor with an unknown field",
        (d: Doc) => (d.valueFloor.amount = "1"),
        "terms.valueFloor.amount",
      ],
      [
        "a floor that is not at a period end",
        (d: Doc) => (d.valueFloor.months = 241),
        "terms.valueFloor.months",
      ],
      [
        "a floor after the maturity",
        (d: Doc) => (d.valueFloor.months = 366),
        "terms.valueFloor.months",
      ],
    ])("%s", (_name, change, path) => {
      expect(refusalOf(fixed(change)).field).toBe(path);
    });

    it("an unknown floor type is an unsupported primitive", () => {
      expect(refusalOf(fixed((d) => (d.valueFloor.type = "X"))).code).toBe(
        "UNSUPPORTED_PRIMITIVE",
      );
    });
  });

  describe("what WHOLE_MONTHS_COMPOUND needs beside it", () => {
    it.each([
      [
        "the purchase-day roll",
        (d: Doc) => (d.schedule.rollDay = "ANCHOR_DAY_CLAMPED"),
        "terms.schedule.rollDay",
      ],
      [
        "no capitalization",
        (d: Doc) => (d.capitalization = { type: "NONE" }),
        "terms.capitalization",
      ],
      [
        "an unrounded base",
        (d: Doc) => (d.capitalization.baseRounding = "NONE"),
        "terms.capitalization",
      ],
      [
        "the per-unit basis",
        (d: Doc) => (d.rounding = { moneyDecimals: 2, mode: "HALF_UP" }),
        "terms.rounding.basis",
      ],
      [
        "the per-holding basis",
        (d: Doc) =>
          (d.rounding = {
            moneyDecimals: 2,
            mode: "HALF_UP",
            basis: "PER_HOLDING",
          }),
        "terms.rounding.basis",
      ],
    ])("refuses %s", (_name, change, path) => {
      expect(refusalOf(composite(change)).field).toBe(path);
    });
  });

  describe("what exists only with WHOLE_MONTHS_COMPOUND", () => {
    const daily = (change: (d: Doc) => void): Doc => {
      const doc = manifestDocument("edo1036");
      change(doc);
      return doc;
    };

    it("refuses the months penalty on another accrual", () => {
      const error = refusalOf(
        daily((d) => {
          d.redemption.penalties = [
            {
              type: "FORFEIT_LAST_MONTHS_INTEREST",
              months: 3,
              untilMonthsAfterPurchase: 60,
            },
          ];
        }),
      );
      expect(error.field).toBe("terms.redemption.penalties");
    });

    it("refuses a value floor on another accrual", () => {
      const error = refusalOf(
        daily((d) => {
          d.valueFloor = {
            type: "GUARANTEED_MULTIPLE_AT_MONTHS",
            months: 120,
            multiple: "2",
          };
        }),
      );
      expect(error.field).toBe("terms.valueFloor");
    });

    it("accepts the roll and the month window on a daily accrual: they are schedule and window rules", () => {
      const terms = parseBondTerms(
        daily((d) => {
          d.schedule.rollDay = "FIRST_OF_PURCHASE_MONTH";
          d.redemption.earliestMonthsAfterPurchase = 1;
        }),
      );
      expect(terms.schedule).toMatchObject({
        rollDay: "FIRST_OF_PURCHASE_MONTH",
      });
    });
  });
});

describe("lotStartOf", () => {
  const schedule = parseBondTerms(compositeDocument("0")).schedule;

  it("is the first of the purchase month under FIRST_OF_PURCHASE_MONTH", () => {
    expect(lotStartOf(schedule, "2026-11-20")).toBe("2026-11-01");
    expect(lotStartOf(schedule, "2024-02-29")).toBe("2024-02-01");
  });

  it("is the purchase date otherwise", () => {
    const clamped = parseBondTerms(manifestDocument("edo1036")).schedule;
    expect(lotStartOf(clamped, "2026-11-20")).toBe("2026-11-20");
  });
});
