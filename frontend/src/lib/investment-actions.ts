import { InvestmentAction, InvestmentTransaction } from '@/types/investment';
import { TransactionStatus } from '@/types/transaction';
import { roundToDecimals } from '@/lib/format';

/**
 * The base action each Money-vocabulary refinement behaves as. Mirrors the
 * backend's `baseInvestmentAction` (`securities/investment-replay.util.ts`):
 * a refinement moves shares and cash exactly like its base and differs only
 * in the kind of income it records, so every place the UI decides behaviour
 * (which fields show, how cash is derived, which sign a total takes)
 * normalizes first, and only labels read the raw action.
 */
const BASE_ACTION_BY_REFINEMENT: Partial<Record<InvestmentAction, InvestmentAction>> = {
  REINVEST_INTEREST: 'REINVEST',
  REINVEST_CAPITAL_GAIN_SHORT: 'REINVEST',
  REINVEST_CAPITAL_GAIN_LONG: 'REINVEST',
  CAPITAL_GAIN_SHORT: 'CAPITAL_GAIN',
  CAPITAL_GAIN_LONG: 'CAPITAL_GAIN',
  REDEEM: 'SELL',
  CAPITAL_GAIN_MEDIUM: 'CAPITAL_GAIN',
  REINVEST_CAPITAL_GAIN_MEDIUM: 'REINVEST',
  MISC_INCOME: 'DIVIDEND',
  SHORT_SELL: 'SELL',
  BUY_TO_COVER: 'BUY',
  // Traded options: Sell to Open refines SHORT_SELL and Buy to Close refines
  // BUY_TO_COVER, but the lookup is one level, so each names the final base.
  BUY_TO_OPEN: 'BUY',
  SELL_TO_CLOSE: 'SELL',
  SELL_TO_OPEN: 'SELL',
  BUY_TO_CLOSE: 'BUY',
};

export function baseInvestmentAction(action: InvestmentAction): InvestmentAction {
  return BASE_ACTION_BY_REFINEMENT[action] ?? action;
}

/**
 * Whether a row moved anything. A VOID row is listed as a record but moved no
 * money and no shares, so it joins no total. Mirrors the backend's
 * `investmentRowHasEffect` (`securities/investment-row-effects.util.ts`).
 */
export function investmentRowHasEffect(tx: Pick<InvestmentTransaction, 'status'>): boolean {
  return tx.status !== TransactionStatus.VOID;
}

/** Distributions paid in cash. Mirrors the backend's `CASH_INCOME_ACTIONS`. */
export const CASH_INCOME_ACTIONS: readonly InvestmentAction[] = [
  'DIVIDEND',
  'INTEREST',
  'CAPITAL_GAIN',
  'CAPITAL_GAIN_SHORT',
  'CAPITAL_GAIN_LONG',
  'CAPITAL_GAIN_MEDIUM',
  'MISC_INCOME',
];

/**
 * The income each reinvestment records: a distribution paid in shares is income
 * of the same kind as its cash twin. Mirrors the backend's `incomeKind`
 * (`securities/investment-replay.util.ts`).
 */
const INCOME_KIND_BY_REINVEST_ACTION: Partial<Record<InvestmentAction, InvestmentAction>> = {
  REINVEST: 'DIVIDEND',
  REINVEST_INTEREST: 'INTEREST',
  REINVEST_CAPITAL_GAIN_SHORT: 'CAPITAL_GAIN_SHORT',
  REINVEST_CAPITAL_GAIN_LONG: 'CAPITAL_GAIN_LONG',
  REINVEST_CAPITAL_GAIN_MEDIUM: 'CAPITAL_GAIN_MEDIUM',
};

/** Distributions paid in shares. */
export const REINVESTED_INCOME_ACTIONS = Object.keys(
  INCOME_KIND_BY_REINVEST_ACTION,
) as InvestmentAction[];

/** Every action that records investment income, in cash or in shares. */
export const INCOME_ACTIONS: readonly InvestmentAction[] = [
  ...CASH_INCOME_ACTIONS,
  ...REINVESTED_INCOME_ACTIONS,
];

/**
 * The kind of income an action records, as the cash-income action it equals,
 * or null for one that records none. `baseInvestmentAction` of the answer is
 * DIVIDEND, INTEREST or CAPITAL_GAIN.
 */
export function incomeKind(action: InvestmentAction): InvestmentAction | null {
  if (CASH_INCOME_ACTIONS.includes(action)) return action;
  return INCOME_KIND_BY_REINVEST_ACTION[action] ?? null;
}

/**
 * The income bucket an action falls in -- DIVIDEND, INTEREST or CAPITAL_GAIN,
 * whether paid in cash or reinvested -- or null for one that records none.
 */
export function incomeBaseKind(action: InvestmentAction): InvestmentAction | null {
  const kind = incomeKind(action);
  return kind === null ? null : baseInvestmentAction(kind);
}

/**
 * Whether a row of `action` may own fees and taxes (charge lines): the trades,
 * the distributions and the reinvestments, and their refinements, and an other
 * expense, whose whole amount is its charge lines. The share-only actions, the
 * option events and the transfer legs take none. Mirrors the backend's
 * `actionTakesChargeLines`.
 */
export function actionTakesChargeLines(action: InvestmentAction): boolean {
  switch (baseInvestmentAction(action)) {
    case 'BUY':
    case 'SELL':
    case 'DIVIDEND':
    case 'INTEREST':
    case 'CAPITAL_GAIN':
    case 'REINVEST':
    case 'RETURN_OF_CAPITAL':
    // An other expense is nothing but its charge lines.
    case 'MISC_EXPENSE':
      return true;
    default:
      return false;
  }
}

/**
 * The employee stock option events. They record what happened to an option
 * and move neither cash nor shares. Mirrors the backend's `OPTION_EVENT_ACTIONS`.
 */
export const OPTION_EVENT_ACTIONS: readonly InvestmentAction[] = [
  'OPTION_GRANT',
  'OPTION_VEST',
  'OPTION_EXERCISE',
  'OPTION_EXPIRE',
];

/** Whether `action` is an option event (`OPTION_EVENT_ACTIONS`). */
export function isOptionEvent(action: InvestmentAction): boolean {
  return OPTION_EVENT_ACTIONS.includes(action);
}

/**
 * Whether `action` corrects a position's cost basis and moves nothing else
 * (`docs/specs/adjust-cost-basis.md`). Mirrors the backend's `isBasisAdjustment`.
 */
export function isBasisAdjustment(action: InvestmentAction | string): boolean {
  return action === 'ADJUST_COST_BASIS';
}

/**
 * Whether a row of `action` moves shares, its refinements included: the
 * trades, the reinvestments, the share adjustments, the transfer legs and a
 * split (whose quantity is its ratio). A cash distribution, an other expense
 * and an option event move none. Mirrors the backend's `SHARE_MOVING_ACTIONS`.
 */
export function actionMovesShares(action: InvestmentAction): boolean {
  switch (baseInvestmentAction(action)) {
    case 'BUY':
    case 'SELL':
    case 'REINVEST':
    case 'TRANSFER_IN':
    case 'TRANSFER_OUT':
    case 'ADD_SHARES':
    case 'REMOVE_SHARES':
    case 'SPLIT':
    // The server derives the quantity it closes (the whole position).
    case 'EXPIRATION':
    // Units of the option position it closes; the stock leg is its own row.
    case 'EXERCISE':
    case 'ASSIGNMENT':
      return true;
    default:
      return false;
  }
}

/**
 * Whether a row of `action` may hold an income category: exactly the actions
 * that record income. A return of capital takes charges and no income
 * category. Mirrors the backend's `actionTakesIncomeCategory`.
 */
export function actionTakesIncomeCategory(action: InvestmentAction): boolean {
  return incomeKind(action) !== null;
}

/**
 * What a cash distribution paid before its fees and taxes, in the security's
 * currency, unsigned: its total, which is the net that was deposited, plus its
 * commission, which is the sum of its charge lines. Two stored money figures,
 * never quantity x price. Mirrors the backend's `investmentGrossAmount`.
 */
export function cashDistributionGross(
  tx: Pick<InvestmentTransaction, 'commission' | 'totalAmount'>,
): number {
  return roundToDecimals(
    Math.abs(Number(tx.totalAmount) || 0) + (Number(tx.commission) || 0),
    4,
  );
}

/**
 * The cash distributions: one cash row, no shares, and a total that is the
 * gross less the fees and taxes. Mirrors the backend's `isCashDistribution`.
 */
export function isCashDistribution(action: InvestmentAction): boolean {
  return CASH_INCOME_ACTIONS.includes(action) || action === 'RETURN_OF_CAPITAL';
}

/**
 * The price an embedded investment line is loaded at for editing. A line's
 * cash amount is recomputed from its quantity, price and commission on every
 * save, and for a cash distribution that is the gross less the commission. A
 * row written before a distribution's charges reduced its amount stores a
 * commission its total never had taken off, so its stored price no longer
 * reproduces its total: such a line loads at the gross its total and
 * commission come to, and an unedited save sends back the amount it stored.
 * Every other line, and a distribution whose price already implies its total,
 * loads its stored price.
 */
export function embeddedLineEntryPrice(
  tx: Pick<InvestmentTransaction, 'action' | 'quantity' | 'price' | 'commission'> & {
    totalAmount?: number | null;
  },
): number {
  const price = Number(tx.price ?? 0);
  const commission = Number(tx.commission) || 0;
  if (
    commission === 0 ||
    tx.totalAmount === null ||
    tx.totalAmount === undefined ||
    !isCashDistribution(tx.action)
  ) {
    return price;
  }
  const quantity = Number(tx.quantity) || 1;
  const total = Math.abs(Number(tx.totalAmount) || 0);
  if (roundToDecimals(quantity * price - commission, 4) === roundToDecimals(total, 4)) {
    return price;
  }
  return roundToDecimals(roundToDecimals(total + commission, 4) / quantity, 10);
}

/**
 * The income one row records, in the security's currency, unsigned: the gross,
 * what the security paid. A cash distribution is its total plus its charges
 * (`cashDistributionGross`), because the total is the net that arrived. A
 * reinvested one is its stored total when it has one (an imported row keeps
 * the file's amount), else quantity x price + commission, because a reinvest
 * created in the app stores no total. A legacy reinvest with neither a total
 * nor a price is left out, as the cost basis leaves it out. Mirrors the
 * backend's `investmentIncomeAmount`.
 */
export function investmentIncomeAmount(
  tx: Pick<InvestmentTransaction, 'action' | 'quantity' | 'price' | 'commission' | 'totalAmount'>,
): number {
  if (CASH_INCOME_ACTIONS.includes(tx.action)) return cashDistributionGross(tx);
  if (!INCOME_KIND_BY_REINVEST_ACTION[tx.action]) return 0;
  const total = Number(tx.totalAmount);
  if (Number.isFinite(total) && total !== 0) return Math.abs(total);
  const price = Number(tx.price);
  if (tx.price === null || !Number.isFinite(price) || price <= 0) return 0;
  const quantity = Number(tx.quantity) || 0;
  const commission = Number(tx.commission) || 0;
  return roundToDecimals(quantity * price + commission, 4);
}

/**
 * Whether an action may carry accrued interest. REDEEM only -- and deliberately
 * not keyed on the base action, which is SELL and would let every sale offer it.
 * Mirrors `ACCRUED_INTEREST_ACTIONS` (backend `securities/accrued-interest.util.ts`).
 */
export function supportsAccruedInterest(action: InvestmentAction | string): boolean {
  return action === 'REDEEM';
}

/**
 * What the cash account receives: a redemption's proceeds plus the accrued
 * interest paid out with them. The interest is stored on a linked INTEREST
 * transaction, so the two are added for display in exactly one place -- the
 * mirror of the backend's `disposalCashAmount`.
 */
export function redemptionTotalWithInterest(
  totalAmount: number,
  accruedInterest: number | null | undefined,
): number {
  return roundToDecimals(Number(totalAmount) + Number(accruedInterest ?? 0), 4);
}

/**
 * The money one register or report row stands for: a redemption's accrued
 * interest moved with its proceeds, so the row shows what the cash account
 * received rather than the stored proceeds, which are only part of it. The
 * interest's own row is left out of every list `getTransactions` returns, so a
 * list that prints `totalAmount` alone shows that interest nowhere.
 */
export function investmentRowTotal(
  tx: Pick<InvestmentTransaction, 'action' | 'totalAmount' | 'accruedInterest'>,
): number {
  return supportsAccruedInterest(tx.action)
    ? redemptionTotalWithInterest(tx.totalAmount, tx.accruedInterest)
    : tx.totalAmount;
}

/**
 * The stored total of a purchase or a sale whose quantity, price and charges
 * do not come to it, or `null` when they do and the total can be worked out
 * from them.
 *
 * An imported row can hold all four figures as its source stated them: Money
 * renews a certificate as 505.05 units at 1 less 0.18, for a total of 489.82
 * with 15.05 of interest beside it. The total is the fact (INV-TRADE-001), so
 * an edit form keeps it until the person restates it.
 */
export function unreproducedTradeTotal(
  tx: Pick<InvestmentTransaction, 'action' | 'quantity' | 'price' | 'commission' | 'totalAmount'>,
): number | null {
  const base = baseInvestmentAction(tx.action);
  if (base !== 'BUY' && base !== 'SELL') return null;
  const total = Number(tx.totalAmount);
  if (!Number.isFinite(total) || total <= 0) return null;
  const gross = Number(tx.quantity ?? 0) * Number(tx.price ?? 0);
  const charges = Number(tx.commission ?? 0);
  const computed = base === 'BUY' ? gross + charges : gross - charges;
  return roundToDecimals(computed, 4) === roundToDecimals(total, 4) ? null : total;
}
