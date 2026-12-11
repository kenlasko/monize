import { InvestmentAction } from "../securities/entities/investment-transaction.entity";
import { actionTakesIncomeCategory } from "../securities/investment-charges.util";

/**
 * The QIF investment action vocabulary, read by the importer
 * (`import-investment-processor.service.ts`) and by the parser, which lists a
 * Microsoft Money "Category|[Account]" field's category for mapping only where
 * the import will use it (`qifActionUsesCategory`).
 *
 * Actions are matched lowercased; an `X` suffix (the cash moved through
 * another account) is stripped first, and the full spelling tried after.
 */

/** Sign of the cash leg per Quicken cash-only action; 0 keeps the file's sign. */
const CASH_ONLY_SIGN: Readonly<Record<string, -1 | 0 | 1>> = {
  miscexp: -1,
  margint: -1,
  withdrw: -1,
  miscinc: 1,
  contrib: 1,
  cash: 0,
};

const INVESTMENT_ACTIONS: Readonly<Record<string, InvestmentAction>> = {
  buy: InvestmentAction.BUY,
  sell: InvestmentAction.SELL,
  div: InvestmentAction.DIVIDEND,
  intinc: InvestmentAction.INTEREST,
  // Quicken/Money distinguish the term of a capital-gain distribution and
  // whether it was reinvested; Monize carries the full vocabulary (issues
  // #1149 and #2975), so nothing is collapsed.
  cglong: InvestmentAction.CAPITAL_GAIN_LONG,
  cgshort: InvestmentAction.CAPITAL_GAIN_SHORT,
  cgmid: InvestmentAction.CAPITAL_GAIN_MEDIUM,
  stksplit: InvestmentAction.SPLIT,
  shrsin: InvestmentAction.TRANSFER_IN,
  shrsout: InvestmentAction.TRANSFER_OUT,
  reinvdiv: InvestmentAction.REINVEST,
  reinvint: InvestmentAction.REINVEST_INTEREST,
  reinvlg: InvestmentAction.REINVEST_CAPITAL_GAIN_LONG,
  reinvsh: InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT,
  reinvmd: InvestmentAction.REINVEST_CAPITAL_GAIN_MEDIUM,
  // Quicken-specific actions (cash-only ones are CASH_ONLY_SIGN above)
  // Return of capital is not a dividend: it comes off the basis (#1800).
  rtrncap: InvestmentAction.RETURN_OF_CAPITAL,
  shtsell: InvestmentAction.SHORT_SELL,
  cvrshrt: InvestmentAction.BUY_TO_COVER,
  xin: InvestmentAction.TRANSFER_IN,
  xout: InvestmentAction.TRANSFER_OUT,
  // Employee stock option events are recorded, and move neither cash nor
  // shares (`docs/specs/money-investment-activities.md`).
  exercise: InvestmentAction.OPTION_EXERCISE,
  expire: InvestmentAction.OPTION_EXPIRE,
  grant: InvestmentAction.OPTION_GRANT,
  vest: InvestmentAction.OPTION_VEST,
  // Emitted by the CSV parser (CANONICAL_TO_QIF_ACTION in csv-parser.ts)
  // for uncosted share adjustments; not part of the QIF vocabulary.
  addshares: InvestmentAction.ADD_SHARES,
  removeshares: InvestmentAction.REMOVE_SHARES,
};

function own<T>(
  table: Readonly<Record<string, T>>,
  key: string,
): T | undefined {
  return Object.prototype.hasOwnProperty.call(table, key)
    ? table[key]
    : undefined;
}

/**
 * Quicken's other income and other expense, when the row names a security:
 * income or an expense of that security, an investment row of its own. With
 * no security they stay the plain cash rows of `CASH_ONLY_SIGN`.
 */
const SECURITY_MISC_ACTIONS: Readonly<Record<string, InvestmentAction>> = {
  miscinc: InvestmentAction.MISC_INCOME,
  miscexp: InvestmentAction.MISC_EXPENSE,
};

/**
 * The cash leg's sign of a Quicken cash-only action (MiscExp, MiscInc, Cash,
 * ...), which writes a plain cash row and no investment row; `undefined` for
 * any other action, and for MiscInc / MiscExp naming a security, which are
 * investment rows (`qifInvestmentAction`).
 */
export function qifCashOnlySign(
  action: string,
  hasSecurity = false,
): -1 | 0 | 1 | undefined {
  const key = action.toLowerCase().replace(/x$/, "");
  if (hasSecurity && own(SECURITY_MISC_ACTIONS, key) !== undefined) {
    return undefined;
  }
  return own(CASH_ONLY_SIGN, key);
}

/** The Monize action a QIF investment action maps to, or `null` when none. */
export function qifInvestmentAction(
  action: string,
  hasSecurity = false,
): InvestmentAction | null {
  const lowered = action.toLowerCase();
  const table = hasSecurity
    ? { ...INVESTMENT_ACTIONS, ...SECURITY_MISC_ACTIONS }
    : INVESTMENT_ACTIONS;
  return own(table, lowered.replace(/x$/, "")) ?? own(table, lowered) ?? null;
}

/**
 * Whether the import writes a row of this QIF action with its `L` category: a
 * cash-only row's category, or a distribution's income category
 * (`actionTakesIncomeCategory`). Every other action ignores it. A cash
 * transfer (`isQifCashTransfer`) takes none either; the caller settles that.
 */
export function qifActionUsesCategory(action: string): boolean {
  if (qifCashOnlySign(action) !== undefined) return true;
  const mapped = qifInvestmentAction(action);
  return mapped !== null && actionTakesIncomeCategory(mapped);
}
