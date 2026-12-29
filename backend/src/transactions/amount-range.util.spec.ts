import { BadRequestException } from "@nestjs/common";
import type { SelectQueryBuilder } from "typeorm";
import {
  AMOUNT_DIRECTIONS,
  type AmountDirection,
  type AmountRange,
  amountRangeNarrows,
  amountRangeSql,
  applyAmountRange,
  parseAmountDirection,
} from "./amount-range.util";

/** The conditions the helper adds, in order, with their parameters. */
function applied(
  amountSql: string,
  range: AmountRange,
  paramPrefix?: string,
): unknown[][] {
  const andWhere = jest.fn();
  applyAmountRange(
    { andWhere } as unknown as SelectQueryBuilder<object>,
    amountSql,
    range,
    paramPrefix,
  );
  return andWhere.mock.calls;
}

describe("applyAmountRange", () => {
  const LINE = "COALESCE(s.amount, t.amount)";

  it("compares the signed amount when no direction is given", () => {
    expect(applied("t.amount", { amountFrom: -30, amountTo: -20 })).toEqual([
      ["t.amount >= :amountFrom", { amountFrom: -30 }],
      ["t.amount <= :amountTo", { amountTo: -20 }],
    ]);
  });

  it("adds nothing with neither a bound nor a direction", () => {
    expect(applied("t.amount", {})).toEqual([]);
  });

  it.each<[AmountDirection, unknown[][]]>([
    ["any", []],
    ["in", [[`${LINE} > 0`]]],
    ["out", [[`${LINE} < 0`]]],
  ])("bounds the magnitude under %s, and holds its sign", (direction, sign) => {
    expect(
      applied(LINE, {
        amountFrom: 20,
        amountTo: 30,
        amountDirection: direction,
      }),
    ).toEqual([
      [`ABS(${LINE}) >= :amountFrom`, { amountFrom: 20 }],
      [`ABS(${LINE}) <= :amountTo`, { amountTo: 30 }],
      ...sign,
    ]);
  });

  it.each<[AmountDirection, unknown[][]]>([
    ["any", []],
    ["in", [["t.amount > 0"]]],
    ["out", [["t.amount < 0"]]],
  ])("narrows by sign alone under %s with no bound", (direction, expected) => {
    expect(applied("t.amount", { amountDirection: direction })).toEqual(
      expected,
    );
  });

  it("applies a bound of zero, which is defined but falsy", () => {
    expect(
      applied("t.amount", { amountFrom: 0, amountDirection: "any" }),
    ).toEqual([["ABS(t.amount) >= :amountFrom", { amountFrom: 0 }]]);
  });

  it("names its parameters under the caller's prefix", () => {
    expect(
      applied(
        "bf.amount",
        { amountFrom: 20, amountTo: 30, amountDirection: "out" },
        "bf",
      ),
    ).toEqual([
      ["ABS(bf.amount) >= :bfAmountFrom", { bfAmountFrom: 20 }],
      ["ABS(bf.amount) <= :bfAmountTo", { bfAmountTo: 30 }],
      ["bf.amount < 0"],
    ]);
  });
});

describe("amountRangeSql", () => {
  const bounds = { from: "$4", to: "$5" };

  it("bounds the signed amount when no direction is given", () => {
    expect(amountRangeSql("s.amount", undefined, bounds)).toBe(
      "($4::numeric IS NULL OR s.amount >= $4::numeric)" +
        " AND ($5::numeric IS NULL OR s.amount <= $5::numeric)",
    );
  });

  it.each<[AmountDirection, string]>([
    ["any", ""],
    ["in", " AND s.amount > 0"],
    ["out", " AND s.amount < 0"],
  ])("bounds the magnitude under %s, and holds its sign", (direction, sign) => {
    expect(amountRangeSql("s.amount", direction, bounds)).toBe(
      "($4::numeric IS NULL OR ABS(s.amount) >= $4::numeric)" +
        " AND ($5::numeric IS NULL OR ABS(s.amount) <= $5::numeric)" +
        sign,
    );
  });
});

describe("amountRangeNarrows", () => {
  it.each<[AmountRange | undefined, boolean]>([
    [undefined, false],
    [{}, false],
    [{ amountDirection: "any" }, false],
    [{ amountDirection: "in" }, true],
    [{ amountDirection: "out" }, true],
    [{ amountFrom: 0 }, true],
    [{ amountTo: 0 }, true],
    [{ amountFrom: 20, amountDirection: "any" }, true],
  ])("%j narrows: %s", (range, expected) => {
    expect(amountRangeNarrows(range)).toBe(expected);
  });
});

describe("parseAmountDirection", () => {
  it("reads an absent value as no direction", () => {
    expect(parseAmountDirection(undefined)).toBeUndefined();
  });

  it.each([...AMOUNT_DIRECTIONS])("accepts %s", (direction) => {
    expect(parseAmountDirection(direction)).toBe(direction);
  });

  it.each([
    ["an unknown word", "both"],
    ["another case", "IN"],
    ["an empty value", ""],
    ["a repeated key", ["in", "out"]],
  ])("refuses %s", (_label, value) => {
    expect(() => parseAmountDirection(value)).toThrow(BadRequestException);
  });

  it("names the parameter and the values it takes", () => {
    expect(() => parseAmountDirection("both")).toThrow(
      'The value of "amountDirection" must be one of: any, in, out',
    );
  });
});
