import { InvestmentAction } from "./entities/investment-transaction.entity";
import { formatSplitRatio, tradeQuantityLine } from "./split-ratio.util";

describe("formatSplitRatio", () => {
  // The same pairs the client's helper is held to (split-ratio.test.ts).
  it.each([
    [2, "2:1"],
    [5, "5:1"],
    [20, "20:1"],
    [1.5, "3:2"],
    [0.5, "1:2"],
    [0.1, "1:10"],
    [0.05, "1:20"],
    // A third and a seventh, out of the eight decimals the column keeps.
    [0.33333333, "1:3"],
    [0.14285714, "1:7"],
    // No small denominator fits, so one side is a decimal.
    [1.333, "1.333:1"],
    [0.42857143, "1:2.3333"],
  ])("reads %p as %p", (ratio, text) => {
    expect(formatSplitRatio(ratio)).toBe(text);
  });

  it.each([0, -2, NaN, Infinity])("reads %p as no ratio", (ratio) => {
    expect(formatSplitRatio(ratio)).toBeNull();
  });
});

describe("tradeQuantityLine", () => {
  it("states a SPLIT as its ratio", () => {
    expect(tradeQuantityLine(InvestmentAction.SPLIT, 5)).toBe(
      "Split ratio (new:old): 5:1",
    );
  });

  it("states every other action as a share count", () => {
    const others = Object.values(InvestmentAction).filter(
      (action) => action !== InvestmentAction.SPLIT,
    );
    expect(others.length).toBeGreaterThan(5);
    for (const action of others) {
      expect(tradeQuantityLine(action, 5)).toBe("Quantity: 5");
    }
  });

  it("prints a SPLIT quantity that is no ratio as it is", () => {
    expect(tradeQuantityLine(InvestmentAction.SPLIT, 0)).toBe("Quantity: 0");
  });
});
