import {
  investmentSplitLineCharges,
  splitLineReadsCategory,
} from "./investment-split-line.util";

describe("investmentSplitLineCharges", () => {
  it("is the sum of the lines when the line states them", () => {
    expect(
      investmentSplitLineCharges({
        charges: [
          { kind: "FEE" as never, amount: 4.95 },
          { kind: "FEE" as never, amount: 0.35 },
          { kind: "TAX" as never, amount: 15 },
        ],
        commission: 99,
      }),
    ).toBe(20.3);
  });

  it("is zero for an empty list, which removes the lines", () => {
    expect(investmentSplitLineCharges({ charges: [], commission: 5 })).toBe(0);
  });

  it("is the legacy commission when no lines are stated, and zero when neither is", () => {
    expect(investmentSplitLineCharges({ commission: 9.99 })).toBe(9.99);
    expect(investmentSplitLineCharges({ charges: null as never })).toBe(0);
    expect(investmentSplitLineCharges({})).toBe(0);
  });
});

describe("splitLineReadsCategory", () => {
  it("is true for a category line and false for a transfer line's category", () => {
    expect(splitLineReadsCategory({ categoryId: "c" })).toBe(true);
    expect(
      splitLineReadsCategory({ categoryId: "c", transferAccountId: "a" }),
    ).toBe(false);
    expect(splitLineReadsCategory({})).toBe(false);
  });

  it("is true for every investment line: its row may carry categories it does not name", () => {
    expect(
      splitLineReadsCategory({
        investment: { action: "BUY" as never },
      }),
    ).toBe(true);
  });
});
