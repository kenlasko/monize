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
  // whether it was reinvested; Monize carries the full vocabulary (issue
  // #1149), so nothing is collapsed. CGMid/ReinvMd have no Monize term
  // refinement and keep the base action.
  cglong: InvestmentAction.CAPITAL_GAIN_LONG,
  cgshort: InvestmentAction.CAPITAL_GAIN_SHORT,
  cgmid: InvestmentAction.CAPITAL_GAIN,
  stksplit: InvestmentAction.SPLIT,
  shrsin: InvestmentAction.TRANSFER_IN,
  shrsout: InvestmentAction.TRANSFER_OUT,
  reinvdiv: InvestmentAction.REINVEST,
  reinvint: InvestmentAction.REINVEST_INTEREST,
  reinvlg: InvestmentAction.REINVEST_CAPITAL_GAIN_LONG,
  reinvsh: InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT,
  reinvmd: InvestmentAction.REINVEST,
  // Quicken-specific actions (cash-only ones are CASH_ONLY_SIGN above)
  // Return of capital is not a dividend: it comes off the basis (#1800).
  rtrncap: InvestmentAction.RETURN_OF_CAPITAL,
  shtsell: InvestmentAction.SELL,
  cvrshrt: InvestmentAction.BUY,
  xin: InvestmentAction.TRANSFER_IN,
  xout: InvestmentAction.TRANSFER_OUT,
  exercise: InvestmentAction.BUY,
  expire: InvestmentAction.REMOVE_SHARES,
  grant: InvestmentAction.ADD_SHARES,
  vest: InvestmentAction.ADD_SHARES,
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
 * The cash leg's sign of a Quicken cash-only action (MiscExp, MiscInc, Cash,
 * ...), which writes a plain cash row and no investment row; `undefined` for
 * any other action.
 */
export function qifCashOnlySign(action: string): -1 | 0 | 1 | undefined {
  return own(CASH_ONLY_SIGN, action.toLowerCase().replace(/x$/, ""));
}

/** The Monize action a QIF investment action maps to, or `null` when none. */
export function qifInvestmentAction(action: string): InvestmentAction | null {
  const lowered = action.toLowerCase();
  return (
    own(INVESTMENT_ACTIONS, lowered.replace(/x$/, "")) ??
    own(INVESTMENT_ACTIONS, lowered) ??
    null
  );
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
