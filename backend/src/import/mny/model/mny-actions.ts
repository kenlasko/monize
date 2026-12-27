import { InvestmentAction } from "../../../securities/entities/investment-transaction.entity";
import {
  MONEY99_ACTION_BY_CODE,
  MONEY99_CASH_ONLY_ACTIONS,
  MONEY99_UNCONFIRMED_ACTIONS,
} from "./mny-money99";
import type { SecurityType } from "../../../securities/security-enums";
import {
  MONEY2000_ACTION_BY_CODE,
  MONEY2000_SECURITY_TYPE_BY_CODE,
  MONEY2000_CASH_ONLY_ACTIONS,
  MONEY2000_UNCONFIRMED_ACTIONS,
} from "./mny-money2000";

/**
 * Money's investment action codes (`TRN.act`) and the Monize action each maps
 * to. Split out of `mny-model.ts` when Money 97-99 support made the lookups
 * version-dependent; the older numberings' own tables are in `mny-money99.ts`
 * and `mny-money2000.ts`.
 */

/**
 * Which numbering a file's `TRN.act` codes are in. It is not the file format:
 * Money 2000 and 2001 write the same MSISAM file as Money Plus but number
 * their actions as Money 99 does, so a sale in one is a purchase in the
 * other. `actionCodesOf` decides it per file.
 */
export type MnyActionCodes = "money99" | "money2000" | "moneyPlus";

/**
 * Money investment action codes.
 *
 * These are read off `LOT`, which is Money's own record of which transaction
 * opened and closed each tax lot and therefore settles direction without
 * inference: whatever `act` a `LOT.htrnBuy` row carries acquires shares, and
 * whatever `LOT.htrnSell` carries disposes of them. Two independent Money Plus
 * files agree -- the maintainer's (4,616 lots) and the `sample.mny` shipped
 * with Money Plus (41 lots).
 *
 * The previous table came from PR #192's format reference and had **`act` 1 as
 * SELL**, which is backwards: `act` 1 opens 3,520 lots in the maintainer's file
 * and closes none. Every purchase imported as a sale, so no cash ever left a
 * brokerage sleeve, holdings replayed negative, and the investment half of the
 * ledger was pure credit.
 *
 * `act` 0, 5, 14, 15 and 16 appear in no Money Plus file and keep their
 * reference meanings; the fixtures are the only evidence for them (`act` 15
 * opens all 60 of money2002's lots, which is consistent with ADD_SHARES).
 * Where the two schemes disagree the lot evidence wins, because it is
 * measured rather than assumed.
 */
export const MNY_ACTION = {
  /** Money 2001-era buy. No Money Plus file uses it. */
  BUY_LEGACY: 0,
  /** Opens lots, `TRN.amt` positive: the money went out. */
  BUY: 1,
  /** Closes lots, `TRN.amt` negative: the money came in. */
  SELL: 2,
  /** Cash dividend. Has **no** `TRN_INV` row -- the amount is on `TRN.amt`. */
  DIVIDEND: 3,
  /**
   * Money's "Interest" activity: fixed-income interest paid out to a cash
   * account, also without a `TRN_INV` row. Named by the reporter of issue
   * #1149 against Money's own register, which matches Money's QIF vocabulary
   * (`IntInc`); it lands on tax reports as interest, so mapping it to
   * DIVIDEND -- as this table did while the name was unknown -- misfiled it.
   *
   * `TRN.amt` for these rows carries the opposite sign from what Money's UI
   * displays (the same file-side convention that stores a BUY positive), which
   * is why the raw amounts read negative in the preview's flagged rows. The
   * mapper discards the sign and takes direction from the action, so the
   * imported row pays into the cash sleeve regardless.
   */
  INTEREST: 4,
  /** Second reinvestment variant; the 3-versus-5 distinction is unconfirmed. */
  REINVEST_ALT: 5,
  /**
   * Money's "Other Income" activity: cash in from a security, no shares moved
   * (stock-lending income, issue #3323). Named and measured by the money-redux
   * importer on its own Money Plus files (`docs/ms-money-data-model.md`), which
   * agrees with issue #3297 on `act` 7; Money 2000's equivalent is 12.
   */
  OTHER_INCOME: 6,
  /**
   * Money's "Other Expense" activity: cash out for a security, no shares
   * moved. Named by the reporter of issue #3297 against Money's own register,
   * in a file with 778 of them; Money 2000's equivalent is 13.
   */
  OTHER_EXPENSE: 7,
  /**
   * Money's "Return of Capital": cash in, no `TRN_INV` row, no lot, `TRN.amt`
   * negative as a dividend's is. Measured on `sample-moneyplus-regression.mny`:
   * six rows Money's own register names, each paired with its cash through
   * `TRN_XFER`, one of them in a bank account. Money 2000's equivalent is 14.
   */
  RETURN_OF_CAPITAL: 8,
  /** Reinvested distribution: opens lots, and the cash never lands. */
  REINVEST: 9,
  /**
   * Money's "Reinvest Interest" activity: interest earned on a CD or bond
   * accrued straight back into the holding, never landing as cash. Named in
   * issue #1149; QIF's `ReinvInt`. Opens no lot in the one file measured,
   * which is consistent with Money not lot-tracking fixed-income accruals.
   */
  REINVEST_INTEREST: 10,
  /**
   * Opens lots for a stated value that **no cash pays for**: units credited to a
   * plan account from outside it. `act` 1 pairs with a cash row through
   * `TRN_XFER` 2,015 times in 2,029 (`act` 3, 1,090 of 1,090); `act` 12 does so
   * 0 times in 92, exactly like the `act` 9 reinvestments beside it, and 82 of
   * those 92 sit in one employer-matched RRSP (`ACCT.fEmpMatch`).
   *
   * Charging its value to the cash sleeve, as `BUY` does, is what left that
   * account $18,457.22 overdrawn where Money's own cash rows net to $91.00 --
   * the whole discrepancy, to the cent, was this code's 74 non-zero amounts.
   */
  CONTRIBUTION: 12,
  /** Closes lots with no cash. */
  REMOVE_SHARES: 13,
  /** Cash corporate action. Real-world meaning unconfirmed. */
  CAPITAL_GAIN: 14,
  /** Opens lots without a cash leg. Half of a cross-account transfer. */
  ADD_SHARES: 15,
  /** Closes lots without a cash leg. **Never** a sale. */
  REMOVE_SHARES_LEGACY: 16,
  /**
   * Employee stock option grant, on the grant's own security (`SEC.sct` 8,
   * `SEC.hsecLink` the company stock). `TRN_INV.qty` is the options granted
   * and `dPrice` the strike; no cash, no `LOT`, no `TRN_XFER`. Measured on the
   * maintainer's Money Plus file (2026-12-20, issue #3166): three grants.
   */
  OPTION_GRANT: 17,
  /**
   * Employee stock option vesting: `TRN_INV.qty` options vest, no price, no
   * cash. Money writes the whole schedule from the grant wizard, so a file
   * holds future-dated vests. Measured: 72 rows on the same three grants.
   */
  OPTION_VEST: 18,
  /**
   * Employee stock option "Exercise & Sell", the only employee exercise Money
   * Plus offers: `TRN_INV.qty` options exercised, `dPrice` the sale price, and
   * the cash in, `qty x (dPrice - strike)`, paired through `TRN_XFER` with the
   * grant account's cash. Measured on the options sample (2026-12-20,
   * `sample-moneyplus-options.mny`). `mapInvestments` rebuilds it as the
   * same-day-sale employee exercise (`map/employee-exercise.ts`).
   */
  OPTION_EXERCISE: 19,
  /**
   * Employee stock option expiry: `TRN_INV.qty` is what vested, dated the
   * grant's expiry (grant + 10 years in the measured file, so future-dated).
   * Measured: three rows.
   */
  OPTION_EXPIRE: 20,
  /**
   * Money Plus's "Short Sell": the position goes below zero, cash in through
   * `TRN_XFER`, the sale price in `dPrice`. Measured on the options sample.
   */
  SHORT_SELL: 21,
  /** "Buy to Cover": closes a short; cash out through `TRN_XFER`. Measured. */
  BUY_TO_COVER: 22,
  /**
   * Money's "S-Term Cap Gains Dist": a short-term capital-gain distribution
   * paid out to a cash account, not reinvested. Issue #1149; QIF `CGShort`.
   */
  ST_CAPITAL_GAINS_DIST: 24,
  /**
   * Money's "Mid-Term Cap Gains Dist": cash in, no `TRN_INV` row, no lot.
   * Measured on `sample-moneyplus-regression.mny`, where Money's own register
   * names both rows. Money 2000's equivalent is 7.
   */
  MT_CAPITAL_GAINS_DIST: 25,
  /**
   * Money's "L-Term Cap Gains Dist": a long-term capital-gain distribution
   * paid out to a cash account. Issue #1149; QIF `CGLong`.
   */
  LT_CAPITAL_GAINS_DIST: 26,
  /**
   * Money's "Reinvest S-Term CG Dist": a short-term capital-gain distribution
   * bought straight back into the security. Issue #1149; QIF `ReinvSh`.
   * Stored exactly like `act` 9 (issue #2962): `grftt` 16, `TRN.amt`
   * negative, a `TRN_INV` row with a quantity and a price, and no `TRN_XFER`
   * cash counterpart.
   */
  REINVEST_ST_CAPITAL_GAINS: 27,
  /**
   * Money's "Reinvest Mid-Term CG Dist": the mid-term twin of `act` 27, stored
   * the same way and opening a lot. Measured as `act` 25 is, on two rows.
   */
  REINVEST_MT_CAPITAL_GAINS: 28,
  /**
   * Money's "Reinvest L-Term CG Dist": the long-term twin of `act` 27, and
   * stored the same way. Issue #1149; QIF `ReinvLg`.
   */
  REINVEST_LT_CAPITAL_GAINS: 29,
  /**
   * Money's "Redeem CD/Bond": a fixed-income instrument sold back, optionally
   * carrying accrued interest inside its cash figure. Issue #1149. Mapped to
   * Monize's REDEEM (a sale in behaviour), and `TRN.amt` wins as the total
   * (see `totalAmountOf`), so the accrued-interest component is included the
   * same way Money includes it.
   */
  REDEEM_CD_BOND: 30,
  /** Opens lots with no cash: the receiving half of a share transfer. */
  TRANSFER_IN: 32,
  /** Closes lots with no cash: the sending half of a share transfer. */
  TRANSFER_OUT: 33,
  /**
   * "Transfer In Short": a short position arriving from another account. In
   * share terms the receiving account's count falls (`LOT.htrnSell`), so it
   * imports as Money 2000's equivalent does, a REMOVE_SHARES that
   * `pairShareTransfers` links to its `act` 35 partner as the TRANSFER_OUT of
   * a moved short (`docs/specs/money-investment-activities.md` 2.2).
   * Measured on the options sample, paired with its partner through
   * `TRN_XFER` and `hacctLink`, no cash.
   */
  SHORT_TRANSFER_IN: 34,
  /** "Transfer Out Short": the short leaving; the sending count rises. */
  SHORT_TRANSFER_OUT: 35,
  /**
   * The four traded option trades (issue #3166), measured on the options
   * sample: quantity in units of the underlying (2 contracts stored as 200),
   * `dPrice` the per-unit premium, cash through `TRN_XFER` as a BUY or SELL.
   */
  BUY_TO_OPEN: 36,
  SELL_TO_CLOSE: 37,
  SELL_TO_OPEN: 38,
  BUY_TO_CLOSE: 39,
  /** "Expire" of a held option: `qty` the units, no price, no cash. */
  EXPIRE_LONG: 41,
  /** "Expire" of a written option: the same shape. */
  EXPIRE_WRITTEN: 42,
} as const;

const ACTION_BY_CODE: ReadonlyMap<number, InvestmentAction> = new Map([
  [MNY_ACTION.BUY_LEGACY, InvestmentAction.BUY],
  [MNY_ACTION.BUY, InvestmentAction.BUY],
  [MNY_ACTION.SELL, InvestmentAction.SELL],
  [MNY_ACTION.DIVIDEND, InvestmentAction.DIVIDEND],
  [MNY_ACTION.INTEREST, InvestmentAction.INTEREST],
  [MNY_ACTION.REINVEST_ALT, InvestmentAction.REINVEST],
  [MNY_ACTION.OTHER_INCOME, InvestmentAction.MISC_INCOME],
  [MNY_ACTION.OTHER_EXPENSE, InvestmentAction.MISC_EXPENSE],
  [MNY_ACTION.RETURN_OF_CAPITAL, InvestmentAction.RETURN_OF_CAPITAL],
  [MNY_ACTION.REINVEST, InvestmentAction.REINVEST],
  // Money's activity vocabulary now exists 1:1 in Monize (issue #1149), so
  // nothing is collapsed: the income kind -- interest versus short- versus
  // long-term capital gain, paid out versus reinvested -- survives the import
  // for tax reporting. Each of these behaves financially exactly as its base
  // action does (see `baseInvestmentAction`).
  [MNY_ACTION.REINVEST_INTEREST, InvestmentAction.REINVEST_INTEREST],
  // Money's Add Shares: units with no cash and no income. The stated value
  // becomes the per-share price, which an ADD_SHARES row keeps as cost basis
  // (issue #2966); a zero value leaves the row unpriced.
  [MNY_ACTION.CONTRIBUTION, InvestmentAction.ADD_SHARES],
  [MNY_ACTION.REMOVE_SHARES, InvestmentAction.REMOVE_SHARES],
  [MNY_ACTION.CAPITAL_GAIN, InvestmentAction.CAPITAL_GAIN],
  [MNY_ACTION.ADD_SHARES, InvestmentAction.ADD_SHARES],
  [MNY_ACTION.REMOVE_SHARES_LEGACY, InvestmentAction.REMOVE_SHARES],
  // Employee stock options (issue #3166): the four events, record only for
  // shares and cash; `mapSecurities` types the security they act on as an
  // EMPLOYEE_OPTION from them (`employeeOptionFacts`).
  [MNY_ACTION.OPTION_GRANT, InvestmentAction.OPTION_GRANT],
  [MNY_ACTION.OPTION_VEST, InvestmentAction.OPTION_VEST],
  [MNY_ACTION.OPTION_EXERCISE, InvestmentAction.OPTION_EXERCISE],
  [MNY_ACTION.OPTION_EXPIRE, InvestmentAction.OPTION_EXPIRE],
  [MNY_ACTION.ST_CAPITAL_GAINS_DIST, InvestmentAction.CAPITAL_GAIN_SHORT],
  [MNY_ACTION.MT_CAPITAL_GAINS_DIST, InvestmentAction.CAPITAL_GAIN_MEDIUM],
  [MNY_ACTION.LT_CAPITAL_GAINS_DIST, InvestmentAction.CAPITAL_GAIN_LONG],
  [
    MNY_ACTION.REINVEST_ST_CAPITAL_GAINS,
    InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT,
  ],
  [
    MNY_ACTION.REINVEST_MT_CAPITAL_GAINS,
    InvestmentAction.REINVEST_CAPITAL_GAIN_MEDIUM,
  ],
  [
    MNY_ACTION.REINVEST_LT_CAPITAL_GAINS,
    InvestmentAction.REINVEST_CAPITAL_GAIN_LONG,
  ],
  [MNY_ACTION.REDEEM_CD_BOND, InvestmentAction.REDEEM],
  [MNY_ACTION.TRANSFER_IN, InvestmentAction.TRANSFER_IN],
  [MNY_ACTION.TRANSFER_OUT, InvestmentAction.TRANSFER_OUT],
  // Shorts and traded options (issue #3166, the options sample). A short
  // moving between accounts runs the share counts backwards, as Money 2000's
  // does (`mny-money2000.ts`); act 40 is unseen and stays unknown.
  [MNY_ACTION.SHORT_SELL, InvestmentAction.SHORT_SELL],
  [MNY_ACTION.BUY_TO_COVER, InvestmentAction.BUY_TO_COVER],
  [MNY_ACTION.SHORT_TRANSFER_IN, InvestmentAction.REMOVE_SHARES],
  [MNY_ACTION.SHORT_TRANSFER_OUT, InvestmentAction.ADD_SHARES],
  [MNY_ACTION.BUY_TO_OPEN, InvestmentAction.BUY_TO_OPEN],
  [MNY_ACTION.SELL_TO_CLOSE, InvestmentAction.SELL_TO_CLOSE],
  [MNY_ACTION.SELL_TO_OPEN, InvestmentAction.SELL_TO_OPEN],
  [MNY_ACTION.BUY_TO_CLOSE, InvestmentAction.BUY_TO_CLOSE],
  [MNY_ACTION.EXPIRE_LONG, InvestmentAction.EXPIRATION],
  [MNY_ACTION.EXPIRE_WRITTEN, InvestmentAction.EXPIRATION],
]);

/**
 * Codes whose meaning is inferred or reported rather than measured here. A
 * mapper must attach a warning to every transaction it maps through one of
 * these, so the verification report shows the user what was assumed.
 *
 * The `act` 10 / 24 / 26 / 30 distribution family is the converse: each is
 * named by issue #1149's reporter against Money's own register and
 * corroborated by Money's QIF vocabulary, but no file available here carries
 * one, so their `TRN_INV` shape and lot behaviour are unmeasured. `act` 6
 * and 7 are the same: the money-redux importer's notes and issue #3297's
 * reporter named them and no file here carries one. Both kinds are mapped and
 * reported, which is the rule. Codes 17, 18 and 20 turned up
 * in real files with no lot and no name to explain them and were skipped
 * until the maintainer's file named them as employee stock option events
 * (issue #3166); 19, the exercise between them, left it when the options
 * sample recorded one (Money's "Exercise & Sell"). `act` 4
 * left this set when issue #1149 named it: its cash-only behaviour was
 * already measured, so nothing about it is assumed any more. `act` 27 and 29
 * left it with issue #2962: a Money Plus file stores them exactly as it
 * stores the `act` 9 reinvestment they map like, and every holding and
 * balance they touched imported equal to Money's. `act` 12 left it with
 * issue #2966: it maps to a priced Add Shares, which is what Money calls it.
 */
export const MNY_UNCONFIRMED_ACTIONS: ReadonlySet<number> = new Set([
  MNY_ACTION.REINVEST_ALT,
  MNY_ACTION.OTHER_INCOME,
  MNY_ACTION.OTHER_EXPENSE,
  MNY_ACTION.CAPITAL_GAIN,
  MNY_ACTION.REINVEST_INTEREST,
  MNY_ACTION.ST_CAPITAL_GAINS_DIST,
  MNY_ACTION.LT_CAPITAL_GAINS_DIST,
  MNY_ACTION.REDEEM_CD_BOND,
]);

/**
 * Codes that carry their amount on `TRN.amt` alone, with no `TRN_INV` row.
 * Iterating `TRN_INV` instead of `TRN` drops every one of them, which is
 * PR #192 issue 4.
 *
 * `act` 3 and 4 are measured: every such row in both Money Plus files is
 * absent from `TRN_INV`. So are `act` 8 and 25, on the regression sample. The
 * `act` 24 / 26 cash capital-gain distributions are inferred to share the
 * shape -- they are cash payouts exactly like 3 and 4, and no available file
 * carries one to measure. So are `act` 6 and 7, whose Money 2000 equivalents
 * are measured without one. Membership here only suppresses the
 * missing-detail warning; a detail row, if a file does supply one, is still
 * read and used.
 */
const CASH_ONLY_ACTIONS: ReadonlySet<number> = new Set([
  MNY_ACTION.DIVIDEND,
  MNY_ACTION.INTEREST,
  MNY_ACTION.OTHER_INCOME,
  MNY_ACTION.OTHER_EXPENSE,
  MNY_ACTION.RETURN_OF_CAPITAL,
  MNY_ACTION.ST_CAPITAL_GAINS_DIST,
  MNY_ACTION.MT_CAPITAL_GAINS_DIST,
  MNY_ACTION.LT_CAPITAL_GAINS_DIST,
]);

const ACTION_TABLES: Record<
  MnyActionCodes,
  ReadonlyMap<number, InvestmentAction>
> = {
  money99: MONEY99_ACTION_BY_CODE,
  money2000: MONEY2000_ACTION_BY_CODE,
  moneyPlus: ACTION_BY_CODE,
};

const UNCONFIRMED_ACTIONS: Record<MnyActionCodes, ReadonlySet<number>> = {
  // The codes read by their Money 2000 meaning.
  money99: MONEY99_UNCONFIRMED_ACTIONS,
  money2000: MONEY2000_UNCONFIRMED_ACTIONS,
  moneyPlus: MNY_UNCONFIRMED_ACTIONS,
};

const CASH_ONLY_ACTIONS_BY_CODES: Record<
  MnyActionCodes,
  ReadonlySet<number>
> = {
  money99: MONEY99_CASH_ONLY_ACTIONS,
  money2000: MONEY2000_CASH_ONLY_ACTIONS,
  moneyPlus: CASH_ONLY_ACTIONS,
};

/**
 * The Monize action for a Money `act` code, or null when the code is unknown.
 * Unknown codes are skipped and counted, never guessed. The table depends on
 * the file's numbering: Money 97-2001 number their actions differently, and
 * their SELL (1) is Money Plus's BUY.
 *
 * Direction always comes from the action -- `TRN_INV.qty` is stored positive,
 * so inferring buy-versus-sell from a quantity sign silently corrupts
 * positions.
 */
export function mapInvestmentAction(
  act: number,
  codes: MnyActionCodes,
): InvestmentAction | null {
  return ACTION_TABLES[codes].get(act) ?? null;
}

/**
 * True when `act` is mapped through a meaning that is inferred rather than
 * measured (`MNY_UNCONFIRMED_ACTIONS`, `MONEY2000_UNCONFIRMED_ACTIONS`).
 */
export function isUnconfirmedInvestmentAction(
  act: number,
  codes: MnyActionCodes,
): boolean {
  return UNCONFIRMED_ACTIONS[codes].has(act);
}

/**
 * False for the actions that carry no `TRN_INV` row -- the cash distributions.
 * Files confirm the measured half: every `act` 3, 4, 8 and 25 row is
 * absent from `TRN_INV`, and every other action they contain has a row
 * there. The `act` 6, 7, 24 and 26 members are inferred from moving cash and
 * no shares; see `CASH_ONLY_ACTIONS`.
 */
export function hasInvestmentDetail(
  act: number,
  codes: MnyActionCodes,
): boolean {
  return !CASH_ONLY_ACTIONS_BY_CODES[codes].has(act);
}

const NO_SECURITY_TYPES: ReadonlyMap<number, SecurityType> = new Map();

/**
 * The Monize security type for each `SEC.sct` code this numbering is known to
 * use. Only Money 2000's are measured; the others import with no type.
 */
export function securityTypesFor(
  codes: MnyActionCodes,
): ReadonlyMap<number, SecurityType> {
  return codes === "money2000"
    ? MONEY2000_SECURITY_TYPE_BY_CODE
    : NO_SECURITY_TYPES;
}
