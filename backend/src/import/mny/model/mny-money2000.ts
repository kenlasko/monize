import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import type { SecurityType } from "../../../securities/security-enums";

/**
 * Microsoft Money 2000 / 2001 investment action codes (`TRN.act`).
 *
 * These versions write an MSISAM file, like Money 2002 onwards, but number
 * their actions the Money 97-99 way: `act` 0 is a purchase and 1 a sale, where
 * Money Plus uses 1 for a purchase and 2 for a sale. Read through the Money
 * Plus table every sale imported as a purchase (issue #2975: no sale at all in
 * 897 investment rows, and a fund sold in full showing twice its units).
 *
 * Every code is **measured** on a hand-built German Money 2000 (v8.0) file,
 * `__fixtures__/sample-money2000-de-investments.mny`, whose author recorded
 * each activity once and listed it with its German label, quantity, price,
 * fee and cash movement. Each code's direction is the file's own: the
 * activity a `LOT.htrnBuy` names acquires, the one a `LOT.htrnSell` names
 * disposes, and the cash ones pair with a cash row through `TRN_XFER` and
 * carry no `TRN_INV` row. Where the codes overlap Money 99's they agree
 * (`mny-money99.ts`).
 *
 * Which files use this numbering: an MSISAM file without a `BILL` table
 * (`actionCodesOf`). `money2001.mny` is one, and its trades are `act` 0,
 * which no Money Plus file uses; `money2002.mny`, the first with `BILL`, is
 * Money Plus numbered.
 */
export const MONEY2000_ACTION = {
  /** "Kauf": opens a lot. */
  BUY: 0,
  /** "Verkauf": closes a lot. Money Plus's 1 is BUY. */
  SELL: 1,
  /** "Zins": interest paid out; no `TRN_INV` row. */
  INTEREST: 2,
  /** "Zinsen wieder anlegen": interest bought back into the holding. */
  REINVEST_INTEREST: 3,
  /** "Dividende": a cash dividend; no `TRN_INV` row. */
  DIVIDEND: 4,
  /** "Dividende wieder anlegen": opens a lot, no cash pairing. */
  REINVEST: 5,
  /** "Kurzfr. Kap.gewinn": short-term capital-gain distribution. */
  ST_CAPITAL_GAINS_DIST: 6,
  /** "Mittelfr. Kursgewinne": medium-term capital-gain distribution. */
  MT_CAPITAL_GAINS_DIST: 7,
  /** "Langfr. Kap.gewinnverteilung": long-term capital-gain distribution. */
  LT_CAPITAL_GAINS_DIST: 8,
  /** "Kurzfr. Kap.gewinn wieder anl.": reinvested short-term gain. */
  REINVEST_ST_CAPITAL_GAINS: 9,
  /**
   * "Mittelfr. Kursgewinne wieder anl.": reinvested medium-term gain. Money
   * 2000 refused to record one ("invalid activity") however it was entered, so
   * no file shows it; 10 is the gap between the short-term 9 and the long-term
   * 11, as 7 is between 6 and 8. Inferred, so it is reported.
   */
  REINVEST_MT_CAPITAL_GAINS: 10,
  /** "Langfr. Kap.gewinn wieder anl.": reinvested long-term gain. */
  REINVEST_LT_CAPITAL_GAINS: 11,
  /**
   * "Sonstige Einkünfte": cash in, no shares. The investment row carries the
   * security and the category and pairs through `TRN_XFER` with the cash row.
   */
  OTHER_INCOME: 12,
  /** "Sonstige Ausgaben": cash out, no shares; stored as `OTHER_INCOME` is. */
  OTHER_EXPENSE: 13,
  /**
   * "Rendite": cash in, no `TRN_INV` row, no lot. The file's author read it as
   * Return of Capital, the one activity of Money's English list no other
   * German label matches; the name is inferred, so it is reported.
   */
  RETURN_OF_CAPITAL: 14,
  /** "Aktien hinzufügen": opens a lot with no cash. */
  ADD_SHARES: 15,
  /** "Aktien entfernen": closes a lot with no cash. Never a sale. */
  REMOVE_SHARES: 16,
  /** "Leerverkauf": a short sale; cash in, the position goes below zero. */
  SHORT_SELL: 17,
  /** "Deckungskauf": buy to cover; cash out, closes the short position. */
  BUY_TO_COVER: 18,
  /** "Bewilligung": employee stock option grant, no cash. */
  OPTION_GRANT: 19,
  /** "Übertragen": employee stock option vesting, no cash. */
  OPTION_VEST: 20,
  /**
   * "Ausüben": employee stock option exercise. Paired with a cash row of zero;
   * Money recorded no purchase of the underlying.
   */
  OPTION_EXERCISE: 21,
  /** "Verfallen": employee stock option expiry, no cash. */
  OPTION_EXPIRE: 22,
  /** "Sparbrief/Rentenwert auszahlen": a bond or certificate redeemed. */
  REDEEM_CD_BOND: 23,
  /**
   * "Umbuchung auf": units arriving from another account. Its partner is the
   * `TRANSFER_OUT` row, linked through `TRN_XFER`; both open and close lots.
   */
  TRANSFER_IN: 25,
  /** "Umbuchung von": units leaving for another account. */
  TRANSFER_OUT: 26,
  /**
   * "Umbuchung auf (Short)": a short position arriving. In share terms the
   * receiving account's count goes down: it is `LOT.htrnSell`.
   */
  SHORT_TRANSFER_IN: 27,
  /** "Umbuchung von (Short)": a short position leaving; the count goes up. */
  SHORT_TRANSFER_OUT: 28,
} as const;

export const MONEY2000_ACTION_BY_CODE: ReadonlyMap<number, InvestmentAction> =
  new Map([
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
    // The two halves of a share transfer import as Add / Remove Shares, which
    // `pairShareTransfers` then links into TRANSFER_IN / TRANSFER_OUT, exactly
    // as Money 99's and Money Plus's unlinked halves are.
    [MONEY2000_ACTION.TRANSFER_IN, InvestmentAction.ADD_SHARES],
    [MONEY2000_ACTION.TRANSFER_OUT, InvestmentAction.REMOVE_SHARES],
    // A short position moving between accounts moves the share counts the
    // other way round: the receiving account's count falls. Paired, the
    // receiving account's leg is the TRANSFER_OUT that takes it short and the
    // sending account's the TRANSFER_IN that closes its short
    // (`docs/specs/money-investment-activities.md` section 2.2).
    [MONEY2000_ACTION.SHORT_TRANSFER_IN, InvestmentAction.REMOVE_SHARES],
    [MONEY2000_ACTION.SHORT_TRANSFER_OUT, InvestmentAction.ADD_SHARES],
  ]);

/** Codes whose amount is on `TRN.amt` alone, with no `TRN_INV` row. */
export const MONEY2000_CASH_ONLY_ACTIONS: ReadonlySet<number> = new Set([
  MONEY2000_ACTION.INTEREST,
  MONEY2000_ACTION.DIVIDEND,
  MONEY2000_ACTION.ST_CAPITAL_GAINS_DIST,
  MONEY2000_ACTION.MT_CAPITAL_GAINS_DIST,
  MONEY2000_ACTION.LT_CAPITAL_GAINS_DIST,
  MONEY2000_ACTION.OTHER_INCOME,
  MONEY2000_ACTION.OTHER_EXPENSE,
  MONEY2000_ACTION.RETURN_OF_CAPITAL,
]);

/** Codes mapped through a name the file does not settle. */
export const MONEY2000_UNCONFIRMED_ACTIONS: ReadonlySet<number> = new Set([
  MONEY2000_ACTION.REINVEST_MT_CAPITAL_GAINS,
  MONEY2000_ACTION.RETURN_OF_CAPITAL,
]);

/**
 * Money 2000's security types (`SEC.sct`), measured on the same fixture: each
 * of its securities was created with the type its name says. Codes the file
 * does not show stay unmapped and import with no type, as every other
 * version's do (`sct` codes move between releases; see `mapSecurities`).
 *
 * The table is used for every file numbered the Money 2000 way, which takes in
 * Money 2001: nothing in the file tells the two apart. Money 2001 is not
 * measured. The one 2001 file on hand (`money2001.mny`) holds only index
 * securities, at `sct` 6, which this table leaves unmapped, so nothing seen
 * contradicts it, but a 2001 file using 0, 2, 3, 4 or 7 for another type
 * would import that type wrongly. A person can change it on the security.
 */
export const MONEY2000_SECURITY_TYPE_BY_CODE: ReadonlyMap<
  number,
  SecurityType
> = new Map<number, SecurityType>([
  // "Investmentfonds": the reporter's real Pictet fund read as no type.
  [0, "MUTUAL_FUND"],
  // "Sparbrief": a savings certificate, Monize's GIC.
  [2, "GIC"],
  [3, "STOCK"],
  // "Industrieobligation": a corporate bond.
  [4, "BOND"],
  // "Mitarbeiteraktienoption": an employee stock option grant, Monize's
  // EMPLOYEE_OPTION (`docs/specs/stock-options.md` section 6.5).
  [7, "EMPLOYEE_OPTION"],
]);
