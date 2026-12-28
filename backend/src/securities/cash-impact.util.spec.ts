import {
  computeInvestmentCashImpact,
  isInvestmentActionAllowedInSplit,
} from "./cash-impact.util";
import { InvestmentAction } from "./entities/investment-transaction.entity";

describe("computeInvestmentCashImpact", () => {
  it("returns negative for BUY (cash leaves)", () => {
    expect(computeInvestmentCashImpact(InvestmentAction.BUY, 75, 10, 0)).toBe(
      -750,
    );
  });

  it("includes commission in BUY total", () => {
    expect(
      computeInvestmentCashImpact(InvestmentAction.BUY, 100, 50, 9.99),
    ).toBe(-5009.99);
  });

  it("returns positive for SELL (cash arrives) net of commission", () => {
    expect(
      computeInvestmentCashImpact(InvestmentAction.SELL, 100, 50, 9.99),
    ).toBe(4990.01);
  });

  it.each([
    InvestmentAction.DIVIDEND,
    InvestmentAction.INTEREST,
    InvestmentAction.CAPITAL_GAIN,
    InvestmentAction.RETURN_OF_CAPITAL,
  ])(
    "treats %s with default qty=1 and uses price as the cash amount",
    (action) => {
      expect(computeInvestmentCashImpact(action, 0, 25.5, 0)).toBe(25.5);
      expect(computeInvestmentCashImpact(action, 1, 25.5, 0)).toBe(25.5);
    },
  );

  // docs/specs/money-investment-activities.md (issue #2975).
  it("moves a short sale and its cover as SELL and BUY do", () => {
    expect(
      computeInvestmentCashImpact(InvestmentAction.SHORT_SELL, 4, 25, 1),
    ).toBe(99);
    expect(
      computeInvestmentCashImpact(InvestmentAction.BUY_TO_COVER, 4, 22, 1),
    ).toBe(-89);
  });

  it("pays an other expense's charges out of the cash account, whatever its price", () => {
    expect(
      computeInvestmentCashImpact(InvestmentAction.MISC_EXPENSE, 0, 0, 25),
    ).toBe(-25);
    expect(
      computeInvestmentCashImpact(
        InvestmentAction.MISC_EXPENSE,
        0,
        0,
        25,
        0,
        25,
      ),
    ).toBe(-25);
  });

  it("treats other income and the medium-term gain as distributions", () => {
    expect(
      computeInvestmentCashImpact(InvestmentAction.MISC_INCOME, 0, 12.5, 0),
    ).toBe(12.5);
    expect(
      computeInvestmentCashImpact(
        InvestmentAction.CAPITAL_GAIN_MEDIUM,
        0,
        10,
        1,
      ),
    ).toBe(9);
  });

  it("moves no cash for a stock option event", () => {
    for (const action of [
      InvestmentAction.OPTION_GRANT,
      InvestmentAction.OPTION_VEST,
      InvestmentAction.OPTION_EXERCISE,
      InvestmentAction.OPTION_EXPIRE,
    ]) {
      expect(computeInvestmentCashImpact(action, 10, 25, 0)).toBe(0);
    }
  });

  it("returns 0 for REINVEST (net-zero cash, holdings still update)", () => {
    expect(
      computeInvestmentCashImpact(InvestmentAction.REINVEST, 5, 10, 0),
    ).toBe(0);
  });

  it("returns 0 for share-only actions", () => {
    expect(
      computeInvestmentCashImpact(InvestmentAction.ADD_SHARES, 10, 0, 0),
    ).toBe(0);
    expect(
      computeInvestmentCashImpact(InvestmentAction.REMOVE_SHARES, 10, 0, 0),
    ).toBe(0);
    expect(
      computeInvestmentCashImpact(InvestmentAction.TRANSFER_IN, 10, 5, 0),
    ).toBe(0);
    expect(computeInvestmentCashImpact(InvestmentAction.SPLIT, 2, 0, 0)).toBe(
      0,
    );
  });
});

describe("isInvestmentActionAllowedInSplit", () => {
  it("allows cash-impacting actions", () => {
    [
      InvestmentAction.BUY,
      InvestmentAction.SELL,
      InvestmentAction.DIVIDEND,
      InvestmentAction.INTEREST,
      InvestmentAction.CAPITAL_GAIN,
      InvestmentAction.REINVEST,
      InvestmentAction.RETURN_OF_CAPITAL,
    ].forEach((a) => expect(isInvestmentActionAllowedInSplit(a)).toBe(true));
  });

  it("disallows share-only actions", () => {
    [
      InvestmentAction.ADD_SHARES,
      InvestmentAction.REMOVE_SHARES,
      InvestmentAction.TRANSFER_IN,
      InvestmentAction.TRANSFER_OUT,
      InvestmentAction.SPLIT,
    ].forEach((a) => expect(isInvestmentActionAllowedInSplit(a)).toBe(false));
  });

  it("disallows a cost basis adjustment, which moves no cash (#3344)", () => {
    expect(
      isInvestmentActionAllowedInSplit(InvestmentAction.ADJUST_COST_BASIS),
    ).toBe(false);
    expect(
      computeInvestmentCashImpact(
        InvestmentAction.ADJUST_COST_BASIS,
        10,
        50,
        0,
      ),
    ).toBe(0);
  });

  it("disallows an option's expiry, which moves no cash (stock-options spec 7)", () => {
    expect(isInvestmentActionAllowedInSplit(InvestmentAction.EXPIRATION)).toBe(
      false,
    );
  });
});
