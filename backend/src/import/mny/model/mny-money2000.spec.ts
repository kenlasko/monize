import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import {
  hasInvestmentDetail,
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
    [
      MONEY2000_ACTION.MT_CAPITAL_GAINS_DIST,
      InvestmentAction.CAPITAL_GAIN_MEDIUM,
    ],
    [
      MONEY2000_ACTION.LT_CAPITAL_GAINS_DIST,
      InvestmentAction.CAPITAL_GAIN_LONG,
    ],
    [
      MONEY2000_ACTION.REINVEST_ST_CAPITAL_GAINS,
      InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT,
    ],
    [
      MONEY2000_ACTION.REINVEST_MT_CAPITAL_GAINS,
      InvestmentAction.REINVEST_CAPITAL_GAIN_MEDIUM,
    ],
    [
      MONEY2000_ACTION.REINVEST_LT_CAPITAL_GAINS,
      InvestmentAction.REINVEST_CAPITAL_GAIN_LONG,
    ],
    [MONEY2000_ACTION.OTHER_INCOME, InvestmentAction.MISC_INCOME],
    [MONEY2000_ACTION.OTHER_EXPENSE, InvestmentAction.MISC_EXPENSE],
    [MONEY2000_ACTION.RETURN_OF_CAPITAL, InvestmentAction.RETURN_OF_CAPITAL],
    [MONEY2000_ACTION.ADD_SHARES, InvestmentAction.ADD_SHARES],
    [MONEY2000_ACTION.REMOVE_SHARES, InvestmentAction.REMOVE_SHARES],
    [MONEY2000_ACTION.SHORT_SELL, InvestmentAction.SHORT_SELL],
    [MONEY2000_ACTION.BUY_TO_COVER, InvestmentAction.BUY_TO_COVER],
    [MONEY2000_ACTION.OPTION_GRANT, InvestmentAction.OPTION_GRANT],
    [MONEY2000_ACTION.OPTION_VEST, InvestmentAction.OPTION_VEST],
    [MONEY2000_ACTION.OPTION_EXERCISE, InvestmentAction.OPTION_EXERCISE],
    [MONEY2000_ACTION.OPTION_EXPIRE, InvestmentAction.OPTION_EXPIRE],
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

  it.each([24, 29])("leaves act %i unmapped", (act) => {
    expect(mapInvestmentAction(act, "money2000")).toBeNull();
  });

  // Issue #2975: one Monize action for each Money activity.
  it("gives every Money 2000 activity an action of its own", () => {
    const mapped = Object.values(MONEY2000_ACTION).map((act) =>
      mapInvestmentAction(act, "money2000"),
    );
    expect(mapped).not.toContain(null);
  });

  it("reports the inferred reinvested medium-term gain and Return of Capital", () => {
    const unconfirmed = Object.values(MONEY2000_ACTION).filter((act) =>
      isUnconfirmedInvestmentAction(act, "money2000"),
    );

    expect(unconfirmed).toEqual([
      MONEY2000_ACTION.REINVEST_MT_CAPITAL_GAINS,
      MONEY2000_ACTION.RETURN_OF_CAPITAL,
    ]);
  });

  it("reads a code only Money 2000 shows by its Money 2000 meaning in a Money 99 file, and reports it", () => {
    expect(mapInvestmentAction(MONEY2000_ACTION.SHORT_SELL, "money99")).toBe(
      InvestmentAction.SHORT_SELL,
    );
    expect(
      isUnconfirmedInvestmentAction(MONEY2000_ACTION.SHORT_SELL, "money99"),
    ).toBe(true);
    expect(
      isUnconfirmedInvestmentAction(MONEY99_ACTION.OPTION_GRANT, "money99"),
    ).toBe(false);
    // Measured in the Spanish file as a capital gain; Money 2000's 14 is a
    // return of capital.
    expect(mapInvestmentAction(MONEY99_ACTION.CAPITAL_GAIN, "money99")).toBe(
      InvestmentAction.CAPITAL_GAIN,
    );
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
