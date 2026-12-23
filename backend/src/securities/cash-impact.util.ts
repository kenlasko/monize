import { InvestmentAction } from "./entities/investment-transaction.entity";
import { baseInvestmentAction } from "./investment-replay.util";
import { disposalCashAmount } from "./accrued-interest.util";
import { roundMoney } from "../common/round.util";

export const EMBEDDED_INVESTMENT_SPLIT_ACTIONS: ReadonlySet<InvestmentAction> =
  new Set([
    InvestmentAction.BUY,
    InvestmentAction.SELL,
    InvestmentAction.DIVIDEND,
    InvestmentAction.INTEREST,
    InvestmentAction.CAPITAL_GAIN,
    InvestmentAction.REINVEST,
    // Money-vocabulary refinements: allowed wherever their base is.
    InvestmentAction.REDEEM,
    InvestmentAction.CAPITAL_GAIN_SHORT,
    InvestmentAction.CAPITAL_GAIN_LONG,
    InvestmentAction.REINVEST_INTEREST,
    InvestmentAction.REINVEST_CAPITAL_GAIN_SHORT,
    InvestmentAction.REINVEST_CAPITAL_GAIN_LONG,
    InvestmentAction.CAPITAL_GAIN_MEDIUM,
    InvestmentAction.REINVEST_CAPITAL_GAIN_MEDIUM,
    InvestmentAction.MISC_INCOME,
    InvestmentAction.SHORT_SELL,
    InvestmentAction.BUY_TO_COVER,
    InvestmentAction.BUY_TO_OPEN,
    InvestmentAction.SELL_TO_CLOSE,
    InvestmentAction.SELL_TO_OPEN,
    InvestmentAction.BUY_TO_CLOSE,
    // Cash in like a dividend; the basis reduction is the replay's, not the split's.
    InvestmentAction.RETURN_OF_CAPITAL,
    // Cash out, and all of it the line's charges (`computeInvestmentCashImpact`).
    InvestmentAction.MISC_EXPENSE,
  ]);

export function isInvestmentActionAllowedInSplit(
  action: InvestmentAction,
): boolean {
  return EMBEDDED_INVESTMENT_SPLIT_ACTIONS.has(action);
}

/**
 * Signed cash impact of an investment action in the security's currency,
 * before any FX conversion. Used by transaction-split validation to ensure the
 * embedded investment split's amount matches the implied cash side.
 *
 * Negative = cash leaves the brokerage cash account (BUY, MISC_EXPENSE).
 * Positive = cash arrives in the brokerage cash account (SELL, DIVIDEND,
 *            RETURN_OF_CAPITAL, etc).
 * Zero     = no cash side (REINVEST and the share-only actions).
 */
export function computeInvestmentCashImpact(
  action: InvestmentAction,
  quantity: number,
  price: number,
  commission: number,
  /** Accrued interest paid out with a redemption; see `disposalCashAmount`. */
  accruedInterest: number = 0,
  /**
   * The row's executed total, when it has one. The total is the fact and the
   * price is derived from it (`investment-amount.util.ts`), so a caller holding
   * a stored row passes it rather than letting the cash leg be recomputed from
   * a price that is only a rounded quotient. Omitted, the figure comes from
   * `quantity * price` as it always did.
   */
  totalAmount?: number | null,
): number {
  const q = Number(quantity) || 0;
  const p = Number(price) || 0;
  const c = Number(commission) || 0;
  const stated =
    totalAmount === undefined ||
    totalAmount === null ||
    !Number.isFinite(Number(totalAmount))
      ? null
      : Math.abs(Number(totalAmount));

  switch (baseInvestmentAction(action)) {
    case InvestmentAction.BUY:
      return stated === null ? -(q * p + c) : -stated;
    case InvestmentAction.SELL:
      return disposalCashAmount(
        stated === null ? q * p - c : stated,
        accruedInterest,
      );
    case InvestmentAction.DIVIDEND:
    case InvestmentAction.INTEREST:
    case InvestmentAction.CAPITAL_GAIN:
    case InvestmentAction.RETURN_OF_CAPITAL:
      // Gross less charges, the deposit (INV-CHARGE-002).
      return stated === null ? (q || 1) * p - c : stated;
    case InvestmentAction.MISC_EXPENSE:
      // Its charges, paid out of the cash account.
      return stated === null ? -c : -stated;
    case InvestmentAction.REINVEST:
      return 0;
    default:
      return 0;
  }
}

/**
 * The signed cash amount an embedded investment split moves, in the settlement
 * account's currency: the signed cash impact (security currency) converted at
 * `rate` and rounded to money precision. This is the single definition of that
 * figure -- `createEmbeddedForSplit`'s consistency check and the scheduled
 * posting/forecast paths (issue #1167) all derive the split's cash amount from
 * it, so a re-resolved FX rate produces one recomputed amount everywhere rather
 * than a stored figure that disagrees with a fresh rate.
 */
export function investmentSplitCashAmount(
  action: InvestmentAction,
  quantity: number,
  price: number,
  commission: number,
  rate: number,
): number {
  return roundMoney(
    computeInvestmentCashImpact(action, quantity, price, commission) * rate,
  );
}
