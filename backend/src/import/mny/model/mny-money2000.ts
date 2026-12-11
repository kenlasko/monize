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
   * "Mittelfr. Kursgewinne wieder anl." is not here: Money 2000 refused to
   * record one ("invalid activity") however it was entered, so no file shows
   * how it is stored. Code 10 is the gap between 9 and 11, and stays unmapped
   * rather than guessed.
   */
  /** "Langfr. Kap.gewinn wieder anl.": reinvested long-term gain. */
  REINVEST_LT_CAPITAL_GAINS: 11,
  /** "Sonstige Einkünfte": cash in through a cash row; no shares. */
  OTHER_INCOME: 12,
  /** "Sonstige Ausgaben": cash out through a cash row; no shares. */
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
    // Monize has no medium-term bucket; the generic capital gain names no term
    // rather than claiming one.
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
    // Monize has no short position of its own: the sale and the cover import
    // as the share and cash movements they are, and are reported
    // (`MONEY2000_SHORT_ACTIONS`).
    [MONEY2000_ACTION.SHORT_SELL, InvestmentAction.SELL],
    [MONEY2000_ACTION.BUY_TO_COVER, InvestmentAction.BUY],
    [MONEY2000_ACTION.REDEEM_CD_BOND, InvestmentAction.REDEEM],
    // The two halves of a share transfer import as Add / Remove Shares, which
    // `pairShareTransfers` then links into TRANSFER_IN / TRANSFER_OUT, exactly
    // as Money 99's and Money Plus's unlinked halves are.
    [MONEY2000_ACTION.TRANSFER_IN, InvestmentAction.ADD_SHARES],
    [MONEY2000_ACTION.TRANSFER_OUT, InvestmentAction.REMOVE_SHARES],
    // A short position moving between accounts moves the share counts the
    // other way round: the receiving account's count falls.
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

/**
 * Other income and other expenses: imported as the cash row's own categorized
 * transaction, as Money 99's are (`collapseCashPairs`).
 */
export const MONEY2000_CASH_PAIR_ACTIONS: ReadonlySet<number> = new Set([
  MONEY2000_ACTION.OTHER_INCOME,
  MONEY2000_ACTION.OTHER_EXPENSE,
]);

/** Employee stock option events: no cash and no shares Monize can hold. */
export const MONEY2000_STOCK_OPTION_ACTIONS: ReadonlySet<number> = new Set([
  MONEY2000_ACTION.OPTION_GRANT,
  MONEY2000_ACTION.OPTION_VEST,
  MONEY2000_ACTION.OPTION_EXERCISE,
  MONEY2000_ACTION.OPTION_EXPIRE,
]);

/** Short-sale activities, imported as plain sales and purchases and reported. */
export const MONEY2000_SHORT_ACTIONS: ReadonlySet<number> = new Set([
  MONEY2000_ACTION.SHORT_SELL,
  MONEY2000_ACTION.BUY_TO_COVER,
  MONEY2000_ACTION.SHORT_TRANSFER_IN,
  MONEY2000_ACTION.SHORT_TRANSFER_OUT,
]);

/** Codes mapped through a name the file does not settle. */
export const MONEY2000_UNCONFIRMED_ACTIONS: ReadonlySet<number> = new Set([
  MONEY2000_ACTION.RETURN_OF_CAPITAL,
]);

/**
 * Money 2000's security types (`SEC.sct`), measured on the same fixture: each
 * of its securities was created with the type its name says. Codes the file
 * does not show stay unmapped and import with no type, as every other
 * version's do (`sct` codes move between releases; see `mapSecurities`).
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
  // "Mitarbeiteraktienoption": an employee stock option.
  [7, "OPTION"],
]);
