import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import {
  hasInvestmentDetail,
  isUnconfirmedInvestmentAction,
  mapInvestmentAction,
} from "./mny-actions";
import {
  MNY_TRANSACTION_FLAG,
  isDebtAccountRow,
  isLoanPaymentTemplate,
  isUnpostedRow,
  isVoided,
} from "./mny-model";
import {
  MONEY99_ACTION,
  MONEY99_TRANSACTION_FLAG,
  translateMoney99Flags,
} from "./mny-money99";

describe("translateMoney99Flags", () => {
  it.each([
    ["VOID", MONEY99_TRANSACTION_FLAG.VOID, isVoided],
    ["DEBT_ACCOUNT", MONEY99_TRANSACTION_FLAG.DEBT_ACCOUNT, isDebtAccountRow],
    [
      "LOAN_PAYMENT_TEMPLATE",
      MONEY99_TRANSACTION_FLAG.LOAN_PAYMENT_TEMPLATE,
      isLoanPaymentTemplate,
    ],
    ["UNPOSTED", MONEY99_TRANSACTION_FLAG.UNPOSTED, isUnpostedRow],
  ])(
    "carries Money 99 %s to the bit the Money Plus predicate reads",
    (_name, bit, predicate) => {
      expect(predicate(translateMoney99Flags(bit))).toBe(true);
    },
  );

  it("carries the scheduled-series bit", () => {
    expect(
      translateMoney99Flags(MONEY99_TRANSACTION_FLAG.SCHEDULED_SERIES),
    ).toBe(MNY_TRANSACTION_FLAG.SCHEDULED_SERIES);
  });

  it("keeps the colliding bits apart: a loan template is not voided, a void is not a loan row", () => {
    // Read through the Money Plus masks, Money 99's loan-template bit is VOID
    // and its void bit is the loan-account bit.
    expect(isVoided(MONEY99_TRANSACTION_FLAG.LOAN_PAYMENT_TEMPLATE)).toBe(true);
    expect(isDebtAccountRow(MONEY99_TRANSACTION_FLAG.VOID)).toBe(true);

    const template = translateMoney99Flags(
      MONEY99_TRANSACTION_FLAG.LOAN_PAYMENT_TEMPLATE,
    );
    const voided = translateMoney99Flags(MONEY99_TRANSACTION_FLAG.VOID);
    expect(isVoided(template)).toBe(false);
    expect(isDebtAccountRow(voided)).toBe(false);
  });

  it("drops every bit it has no measurement for", () => {
    // Transfer side, receiving side, split parent and child, series origin:
    // all observed, none read, and each overlaps some Money Plus meaning.
    expect(translateMoney99Flags(0x2 | 0x4 | 0x8 | 0x20 | 0x40 | 0x800)).toBe(
      0,
    );
  });

  it("translates the flag words the test files carry", () => {
    // A pending instance of a scheduled transfer (0xe04) and the loan
    // template's counterpart in the loan account (0x10d).
    expect(isUnpostedRow(translateMoney99Flags(0xe04))).toBe(true);
    const counterpart = translateMoney99Flags(0x10d);
    expect(isLoanPaymentTemplate(counterpart)).toBe(true);
    expect(isVoided(counterpart)).toBe(false);
  });
});

describe("Money 97-99 action codes", () => {
  it.each([
    [MONEY99_ACTION.BUY, InvestmentAction.BUY],
    [MONEY99_ACTION.SELL, InvestmentAction.SELL],
    [MONEY99_ACTION.INTEREST, InvestmentAction.INTEREST],
    [MONEY99_ACTION.DIVIDEND, InvestmentAction.DIVIDEND],
    [MONEY99_ACTION.REINVEST, InvestmentAction.REINVEST],
    [MONEY99_ACTION.CAPITAL_GAIN, InvestmentAction.CAPITAL_GAIN],
    [MONEY99_ACTION.ADD_SHARES, InvestmentAction.ADD_SHARES],
    [MONEY99_ACTION.REMOVE_SHARES, InvestmentAction.REMOVE_SHARES],
    // Issue #2975: one Monize action per Money activity.
    [MONEY99_ACTION.OTHER_INCOME, InvestmentAction.MISC_INCOME],
    [MONEY99_ACTION.OTHER_EXPENSE, InvestmentAction.MISC_EXPENSE],
    [MONEY99_ACTION.OPTION_GRANT, InvestmentAction.OPTION_GRANT],
    [MONEY99_ACTION.OPTION_VEST, InvestmentAction.OPTION_VEST],
    [MONEY99_ACTION.OPTION_EXPIRE, InvestmentAction.OPTION_EXPIRE],
  ])("maps act %i to %s", (act, expected) => {
    expect(mapInvestmentAction(act, "money99")).toBe(expected);
  });

  it("does not read the Money Plus meaning of a shared code", () => {
    expect(mapInvestmentAction(1, "moneyPlus")).toBe(InvestmentAction.BUY);
    expect(mapInvestmentAction(1, "money99")).toBe(InvestmentAction.SELL);
    expect(mapInvestmentAction(4, "moneyPlus")).toBe(InvestmentAction.INTEREST);
    expect(mapInvestmentAction(4, "money99")).toBe(InvestmentAction.DIVIDEND);
    expect(mapInvestmentAction(2, "moneyPlus")).toBe(InvestmentAction.SELL);
    expect(mapInvestmentAction(2, "money99")).toBe(InvestmentAction.INTEREST);
  });

  it.each([24, 29, 31])("leaves act %i unmapped", (act) => {
    expect(mapInvestmentAction(act, "money99")).toBeNull();
  });

  it("reports only the codes read by their Money 2000 meaning as unconfirmed", () => {
    expect(isUnconfirmedInvestmentAction(14, "moneyPlus")).toBe(true);
    expect(isUnconfirmedInvestmentAction(14, "money99")).toBe(false);
    for (const act of Object.values(MONEY99_ACTION)) {
      expect([act, isUnconfirmedInvestmentAction(act, "money99")]).toEqual([
        act,
        false,
      ]);
    }
    expect(isUnconfirmedInvestmentAction(3, "money99")).toBe(true);
    expect(isUnconfirmedInvestmentAction(17, "money99")).toBe(true);
  });

  it.each([
    [MONEY99_ACTION.INTEREST, false],
    [MONEY99_ACTION.DIVIDEND, false],
    [MONEY99_ACTION.CAPITAL_GAIN, false],
    [MONEY99_ACTION.OTHER_INCOME, false],
    [MONEY99_ACTION.OTHER_EXPENSE, false],
    [MONEY99_ACTION.BUY, true],
    [MONEY99_ACTION.REINVEST, true],
  ])("act %i has a TRN_INV row: %s", (act, expected) => {
    expect(hasInvestmentDetail(act, "money99")).toBe(expected);
  });
});
