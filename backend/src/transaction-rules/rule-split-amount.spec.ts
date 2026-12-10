import {
  parseSplitPartAmount,
  percentOfMagnitude,
  splitPercentagesFit,
} from "./rule-split-amount";
import { validateRuleDefinition } from "./rule-validation";

/**
 * A split part's amount as a fixed amount or a percentage (spec
 * `docs/specs/transaction-rules-structural-actions.md` section 3.4): the
 * shapes it is read from, the percentage totals a rule may be saved with, and
 * the integer arithmetic a percentage is computed with.
 */
describe("parseSplitPartAmount", () => {
  it("reads rest, a capture, a fixed amount and a percentage", () => {
    expect(parseSplitPartAmount("rest")).toEqual({ kind: "rest" });
    expect(parseSplitPartAmount("{principal}")).toEqual({
      kind: "capture",
      name: "principal",
    });
    expect(parseSplitPartAmount("120.50")).toEqual({
      kind: "fixed",
      magnitude: 120.5,
    });
    expect(parseSplitPartAmount("100")).toEqual({
      kind: "fixed",
      magnitude: 100,
    });
    expect(parseSplitPartAmount("0.00002500")).toEqual({
      kind: "fixed",
      magnitude: 0.000025,
    });
    expect(parseSplitPartAmount("25%")).toEqual({
      kind: "percent",
      percent: 25,
    });
    expect(parseSplitPartAmount("33.33%")).toEqual({
      kind: "percent",
      percent: 33.33,
    });
    expect(parseSplitPartAmount("100%")).toEqual({
      kind: "percent",
      percent: 100,
    });
  });

  it.each([
    ["a zero amount", "0"],
    ["a zero amount with decimals", "0.00"],
    ["a negative amount", "-12.00"],
    ["a comma decimal separator", "12,00"],
    ["nine decimals", "1.123456789"],
    ["a trailing dot", "12."],
    ["a leading dot", ".5"],
    ["an amount at the rule bound", "1000000000000"],
    ["a currency", "12.00 USD"],
    ["a zero percentage", "0%"],
    ["a percentage over 100", "100.01%"],
    ["a negative percentage", "-5%"],
    ["three decimals of percent", "1.125%"],
    ["a space before the sign", "25 %"],
    ["a non-string", 25],
  ])("refuses %s", (_name, value) => {
    expect(parseSplitPartAmount(value)).toBeNull();
  });
});

describe("splitPercentagesFit", () => {
  const read = (values: string[]) => values.map(parseSplitPartAmount);

  it("accepts parts without a percentage", () => {
    expect(splitPercentagesFit(read(["100", "rest"]))).toBe(true);
  });

  it("accepts percentages alone only when they add up to exactly 100", () => {
    expect(splitPercentagesFit(read(["60%", "25%", "15%"]))).toBe(true);
    expect(splitPercentagesFit(read(["33.33%", "33.33%", "33.34%"]))).toBe(
      true,
    );
    expect(splitPercentagesFit(read(["60%", "25%"]))).toBe(false);
    expect(splitPercentagesFit(read(["60%", "50%"]))).toBe(false);
  });

  it("accepts percentages under 100 beside a rest part", () => {
    expect(splitPercentagesFit(read(["60%", "25%", "rest"]))).toBe(true);
    expect(splitPercentagesFit(read(["10", "25%", "rest"]))).toBe(true);
    expect(splitPercentagesFit(read(["60%", "40%", "rest"]))).toBe(false);
    expect(splitPercentagesFit(read(["60%", "50%", "rest"]))).toBe(false);
  });

  it("refuses percentages beside other parts without a rest part", () => {
    expect(splitPercentagesFit(read(["50%", "10"]))).toBe(false);
    expect(splitPercentagesFit(read(["50%", "{principal}"]))).toBe(false);
  });

  it("leaves an unreadable part to its own error", () => {
    expect(splitPercentagesFit(read(["100%", "bogus"]))).toBe(true);
  });
});

describe("percentOfMagnitude", () => {
  it("rounds half up at the given places", () => {
    expect(percentOfMagnitude(100, 33.33, 2)).toBe(33.33);
    expect(percentOfMagnitude(0.1, 33.35, 4)).toBe(0.0334);
    expect(percentOfMagnitude(0.05, 50, 2)).toBe(0.03);
    expect(percentOfMagnitude(1500.75, 60, 2)).toBe(900.45);
    expect(percentOfMagnitude(1001, 50, 0)).toBe(501);
    expect(percentOfMagnitude(0.00002501, 50, 8)).toBe(0.00001251);
  });

  it("does not drift on float-unfriendly inputs", () => {
    // 0.1 * 0.3 * 100 in floats is 3.0000000000000004.
    expect(percentOfMagnitude(10.1, 30, 2)).toBe(3.03);
    expect(percentOfMagnitude(19.99, 15, 2)).toBe(3);
    expect(percentOfMagnitude(999999999.99, 100, 2)).toBe(999999999.99);
  });
});

describe("split validation of fixed and percentage part amounts", () => {
  const check = (amounts: string[]) =>
    validateRuleDefinition(
      {
        condition: {
          all: [{ field: "description", op: "contains", value: "x" }],
        },
        actions: [
          { type: "split", parts: amounts.map((amount) => ({ amount })) },
        ],
      },
      { authoring: true },
    );

  it("accepts fixed amounts and percentages without a capture", () => {
    expect(check(["100", "30.50", "rest"])).toEqual([]);
    expect(check(["60%", "25%", "15%"])).toEqual([]);
    expect(check(["60%", "25%", "rest"])).toEqual([]);
    expect(check(["10", "25%", "rest"])).toEqual([]);
  });

  it("refuses an unreadable fixed amount or percentage at the part", () => {
    expect(check(["0", "rest"])).toEqual([
      { path: "actions[0].parts[0].amount", code: "INVALID_SHAPE" },
    ]);
    expect(check(["150%", "rest"])).toEqual([
      { path: "actions[0].parts[0].amount", code: "INVALID_SHAPE" },
    ]);
  });

  it.each([
    ["percentages alone under 100", ["60%", "25%"]],
    ["percentages alone over 100", ["60%", "50%"]],
    ["percentages of 100 beside a rest part", ["60%", "40%", "rest"]],
    ["percentages over 100 beside a rest part", ["60%", "50%", "rest"]],
    ["a percentage beside a fixed amount, no rest", ["50%", "10"]],
  ])("refuses %s on the parts", (_name, amounts) => {
    expect(check(amounts)).toEqual([
      { path: "actions[0].parts", code: "SPLIT_PERCENT_TOTAL" },
    ]);
  });
});
