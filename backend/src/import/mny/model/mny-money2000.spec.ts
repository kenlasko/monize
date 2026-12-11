import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import {
  hasInvestmentDetail,
  isShortSaleAction,
  isStockOptionAction,
  isUnconfirmedInvestmentAction,
  mapInvestmentAction,
} from "./mny-actions";
import { MONEY2000_ACTION } from "./mny-money2000";
import { MONEY99_ACTION } from "./mny-money99";

describe("Money 2000 action codes", () => {
  it.each([
    [MONEY2000_ACTION.BUY, InvestmentAction.BUY],
    [MONEY2000_ACTION.SELL, InvestmentAction.SELL],
    [MONEY2000_ACTION.INTEREST, InvestmentAction.INTEREST],
    [MONEY2000_ACTION.REINVEST_INTEREST, InvestmentAction.REINVEST_INTEREST],
    [MONEY2000_ACTION.DIVIDEND, InvestmentAction.DIVIDEND],
    [MONEY2000_ACTION.REINVEST, InvestmentAction.REINVEST],
    [
      MONEY2000_ACTION.ST_CAPITAL_GAINS_DIST,
      InvestmentAction.CAPITAL_GAIN_SHORT,
    ],
    [MONEY2000_ACTION.MT_CAPITAL_GAINS_DIST, InvestmentAction.CAPITAL_GAIN],
    [
      MONEY2000_ACTION.LT_CAPITAL_GAINS_DIST,
      InvestmentAction.CAPITAL_GAIN_LONG,
    ],
    [
      MONEY2000_ACTION.REINVEST_ST_CAPITAL_GAINS,
      InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT,
    ],
    [
      MONEY2000_ACTION.REINVEST_LT_CAPITAL_GAINS,
      InvestmentAction.REINVEST_CAPITAL_GAIN_LONG,
    ],
    [MONEY2000_ACTION.RETURN_OF_CAPITAL, InvestmentAction.RETURN_OF_CAPITAL],
    [MONEY2000_ACTION.ADD_SHARES, InvestmentAction.ADD_SHARES],
    [MONEY2000_ACTION.REMOVE_SHARES, InvestmentAction.REMOVE_SHARES],
    [MONEY2000_ACTION.SHORT_SELL, InvestmentAction.SELL],
    [MONEY2000_ACTION.BUY_TO_COVER, InvestmentAction.BUY],
    [MONEY2000_ACTION.REDEEM_CD_BOND, InvestmentAction.REDEEM],
    [MONEY2000_ACTION.TRANSFER_IN, InvestmentAction.ADD_SHARES],
    [MONEY2000_ACTION.TRANSFER_OUT, InvestmentAction.REMOVE_SHARES],
    // A short position arriving lowers the receiving account's share count.
    [MONEY2000_ACTION.SHORT_TRANSFER_IN, InvestmentAction.REMOVE_SHARES],
    [MONEY2000_ACTION.SHORT_TRANSFER_OUT, InvestmentAction.ADD_SHARES],
  ])("maps act %i to %s", (act, expected) => {
    expect(mapInvestmentAction(act, "money2000")).toBe(expected);
  });

  // Issue #2975: an MSISAM file read through the Money Plus table imported
  // every Money 2000 sale (act 1) as a purchase.
  it("reads act 1 as a sale, where Money Plus reads it as a purchase", () => {
    expect(mapInvestmentAction(1, "money2000")).toBe(InvestmentAction.SELL);
    expect(mapInvestmentAction(1, "moneyPlus")).toBe(InvestmentAction.BUY);
  });

  it("agrees with Money 99 on every code both map", () => {
    for (const act of Object.values(MONEY99_ACTION)) {
      const money99 = mapInvestmentAction(act, "money99");
      if (money99 !== null && act !== MONEY99_ACTION.CAPITAL_GAIN) {
        expect([act, mapInvestmentAction(act, "money2000")]).toEqual([
          act,
          money99,
        ]);
      }
    }
  });

  it.each([
    // Never recorded: Money 2000 refused the activity outright.
    10,
    // The cash pairs and the option events are handled before the lookup.
    MONEY2000_ACTION.OTHER_INCOME,
    MONEY2000_ACTION.OTHER_EXPENSE,
    MONEY2000_ACTION.OPTION_GRANT,
    MONEY2000_ACTION.OPTION_VEST,
    MONEY2000_ACTION.OPTION_EXERCISE,
    MONEY2000_ACTION.OPTION_EXPIRE,
    24,
    29,
  ])("leaves act %i unmapped", (act) => {
    expect(mapInvestmentAction(act, "money2000")).toBeNull();
  });

  it("reports only Return of Capital, whose name is inferred", () => {
    const unconfirmed = Object.values(MONEY2000_ACTION).filter((act) =>
      isUnconfirmedInvestmentAction(act, "money2000"),
    );

    expect(unconfirmed).toEqual([MONEY2000_ACTION.RETURN_OF_CAPITAL]);
  });

  it.each([
    MONEY2000_ACTION.OPTION_GRANT,
    MONEY2000_ACTION.OPTION_VEST,
    MONEY2000_ACTION.OPTION_EXERCISE,
    MONEY2000_ACTION.OPTION_EXPIRE,
  ])("treats act %i as a stock option event", (act) => {
    expect(isStockOptionAction(act, "money2000")).toBe(true);
    expect(isStockOptionAction(act, "moneyPlus")).toBe(false);
  });

  it("keeps Money 99's option events, and not the exercise it never had", () => {
    expect(isStockOptionAction(MONEY99_ACTION.OPTION_GRANT, "money99")).toBe(
      true,
    );
    expect(
      isStockOptionAction(MONEY2000_ACTION.OPTION_EXERCISE, "money99"),
    ).toBe(false);
  });

  it.each([
    MONEY2000_ACTION.SHORT_SELL,
    MONEY2000_ACTION.BUY_TO_COVER,
    MONEY2000_ACTION.SHORT_TRANSFER_IN,
    MONEY2000_ACTION.SHORT_TRANSFER_OUT,
  ])("reports act %i as a short sale in Money 2000 only", (act) => {
    expect(isShortSaleAction(act, "money2000")).toBe(true);
    expect(isShortSaleAction(act, "moneyPlus")).toBe(false);
    expect(isShortSaleAction(act, "money99")).toBe(false);
  });

  it.each([
    [MONEY2000_ACTION.INTEREST, false],
    [MONEY2000_ACTION.DIVIDEND, false],
    [MONEY2000_ACTION.ST_CAPITAL_GAINS_DIST, false],
    [MONEY2000_ACTION.MT_CAPITAL_GAINS_DIST, false],
    [MONEY2000_ACTION.LT_CAPITAL_GAINS_DIST, false],
    [MONEY2000_ACTION.RETURN_OF_CAPITAL, false],
    [MONEY2000_ACTION.BUY, true],
    [MONEY2000_ACTION.SELL, true],
    [MONEY2000_ACTION.REINVEST_INTEREST, true],
    [MONEY2000_ACTION.REDEEM_CD_BOND, true],
  ])("act %i has a TRN_INV row: %s", (act, expected) => {
    expect(hasInvestmentDetail(act, "money2000")).toBe(expected);
  });
});
