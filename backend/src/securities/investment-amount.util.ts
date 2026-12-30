import { MONEY_SCALE, roundMoney, roundToDecimals } from "../common/round.util";
import { InvestmentAction } from "./entities/investment-transaction.entity";
import { totalWithChargesChanged } from "./investment-charges.util";
import { baseInvestmentAction } from "./investment-replay.util";

/**
 * The scale of `investment_transactions.price` -- `NUMERIC(24,10)`, wider than
 * money on purpose (`docs/financial-semantics.md` section 4).
 */
export const INVESTMENT_PRICE_DECIMALS = 10;

/** The fields every total/price derivation reads off a row or a DTO. */
export interface InvestmentAmountInput {
  action: InvestmentAction | string;
  quantity?: number | string | null;
  price?: number | string | null;
  commission?: number | string | null;
}

/** What a caller supplied, with the executed total when it knows one. */
export interface SuppliedInvestmentAmounts extends InvestmentAmountInput {
  /**
   * The executed total in the security's currency, net of nothing but what
   * `deriveInvestmentTotal` puts in it: commission added on an acquisition,
   * subtracted on a disposal and on a cash distribution, accrued interest
   * excluded.
   */
  totalAmount?: number | string | null;
}

/** The pair a write stores: the total as the fact, the price beside it. */
export interface ResolvedInvestmentAmounts {
  totalAmount: number;
  price: number | null;
}

function num(value: number | string | null | undefined): number {
  return Number(value) || 0;
}

/**
 * The total a quantity and a per-share price imply, at money precision.
 *
 * `total_amount` is `quantity * price + commission` for an acquisition and
 * `quantity * price - commission` for a disposal, so a sell's commission
 * reduces proceeds. A cash distribution is on the disposal side: its total is
 * its gross less its charges, the amount that was deposited
 * (`docs/specs/investment-charges.md` section 5.1). `commission` is the sum of
 * the row's charge lines. The share-only actions and everything with no cash
 * side carry no total at all.
 */
export function deriveInvestmentTotal(input: InvestmentAmountInput): number {
  const quantity = num(input.quantity);
  const price = num(input.price);
  const commission = num(input.commission);

  switch (baseInvestmentAction(input.action)) {
    case InvestmentAction.BUY:
      return roundMoney(quantity * price + commission);
    case InvestmentAction.SELL:
      return roundMoney(quantity * price - commission);
    case InvestmentAction.DIVIDEND:
    case InvestmentAction.INTEREST:
    case InvestmentAction.CAPITAL_GAIN:
    case InvestmentAction.RETURN_OF_CAPITAL:
      // The net: what the distribution paid, less its charges (INV-CHARGE-002).
      // A distribution may name no quantity, and then the price is the gross.
      return roundMoney((quantity || 1) * price - commission);
    case InvestmentAction.MISC_EXPENSE:
      // An other expense is its charge lines and nothing else: what left the
      // cash account (`docs/specs/money-investment-activities.md`).
      return roundMoney(commission);
    default:
      // ADD_SHARES / REMOVE_SHARES / SPLIT / REINVEST / the transfer legs move
      // shares without a cash total of their own.
      return 0;
  }
}

/**
 * Whether an action's total is a figure at all, rather than the constant zero
 * `deriveInvestmentTotal` returns for the share-only and no-cash actions. A
 * supplied total is only honoured for these, and not for an other expense,
 * whose total is always its charges.
 */
export function actionCarriesTotal(action: InvestmentAction | string): boolean {
  switch (baseInvestmentAction(action)) {
    case InvestmentAction.BUY:
    case InvestmentAction.SELL:
    case InvestmentAction.DIVIDEND:
    case InvestmentAction.INTEREST:
    case InvestmentAction.CAPITAL_GAIN:
    case InvestmentAction.RETURN_OF_CAPITAL:
    case InvestmentAction.MISC_EXPENSE:
      return true;
    default:
      return false;
  }
}

/**
 * The per-share price an executed total implies, at the price column's own
 * scale.
 *
 * The inverse of `deriveInvestmentTotal`: the commission comes back out of an
 * acquisition's total and back into a disposal's before the division, because
 * the price is what the shares changed hands at, not what the trade cost.
 *
 * `null` when the row cannot say: no shares to divide by, or an action that
 * carries no total. The caller keeps whatever price it already had.
 */
export function derivePriceFromTotal(input: {
  action: InvestmentAction | string;
  totalAmount: number;
  quantity?: number | string | null;
  commission?: number | string | null;
}): number | null {
  const quantity = num(input.quantity);
  const commission = num(input.commission);
  const total = Number(input.totalAmount);
  if (!Number.isFinite(total)) return null;

  switch (baseInvestmentAction(input.action)) {
    case InvestmentAction.BUY:
      if (quantity <= 0) return null;
      return roundToDecimals(
        (total - commission) / quantity,
        INVESTMENT_PRICE_DECIMALS,
      );
    case InvestmentAction.SELL:
      if (quantity <= 0) return null;
      return roundToDecimals(
        (total + commission) / quantity,
        INVESTMENT_PRICE_DECIMALS,
      );
    case InvestmentAction.DIVIDEND:
    case InvestmentAction.INTEREST:
    case InvestmentAction.CAPITAL_GAIN:
    case InvestmentAction.RETURN_OF_CAPITAL:
      // The charges go back in: the price is the gross per share.
      return roundToDecimals(
        (total + commission) / (quantity || 1),
        INVESTMENT_PRICE_DECIMALS,
      );
    default:
      return null;
  }
}

/**
 * The total and the price a write stores, from whatever the caller supplied.
 *
 * **The executed total is the fact; the per-share price is derived from it.**
 * A statement says a sale of 141 shares realised 820.9081; dividing that by
 * 141 gives 5.8220... and storing a price rounded to the cent turns the trade
 * back into 141 x 5.82 = 820.62. So when a caller supplies a total it is
 * stored as given, at money precision, and the price follows it at the price
 * column's ten decimals. When a caller supplies only a price -- an import
 * whose source carries no amount, the assistant, a scheduled posting -- the
 * total is derived from the price, as it always was.
 *
 * A supplied price is kept untouched when it already implies the supplied
 * total, so a caller that sends both consistent figures loses nothing to the
 * division.
 */
export function resolveInvestmentAmounts(
  input: SuppliedInvestmentAmounts,
): ResolvedInvestmentAmounts {
  const price =
    input.price === null || input.price === undefined
      ? null
      : Number(input.price);
  const supplied =
    input.totalAmount === null || input.totalAmount === undefined
      ? null
      : Number(input.totalAmount);

  if (
    supplied === null ||
    !Number.isFinite(supplied) ||
    // Its total is its charges, whatever figure a caller sends beside them.
    baseInvestmentAction(input.action) === InvestmentAction.MISC_EXPENSE
  ) {
    return { totalAmount: deriveInvestmentTotal(input), price };
  }
  if (!actionCarriesTotal(input.action)) {
    return { totalAmount: 0, price };
  }

  const totalAmount = roundMoney(supplied);
  if (
    price !== null &&
    deriveInvestmentTotal({ ...input, price }) === totalAmount
  ) {
    return { totalAmount, price };
  }
  const derived = derivePriceFromTotal({
    action: input.action,
    totalAmount,
    quantity: input.quantity,
    commission: input.commission,
  });
  return { totalAmount, price: derived ?? price };
}

/** What an edit stores, and which of the row's figures it moved. */
export interface EditedInvestmentAmounts {
  /** The total the row holds after the edit; the stored one when untouched. */
  totalAmount: number;
  /** The price the row holds after the edit; the stored one when untouched. */
  price: number | null;
  quantityChanged: boolean;
  priceChanged: boolean;
  commissionChanged: boolean;
  totalChanged: boolean;
  /**
   * False when the edit moved none of the figures a total is made of: the
   * stored total and price stand exactly as they are, and a caller writes
   * neither.
   */
  rederived: boolean;
}

/**
 * The total and the price an EDIT stores (`docs/specs/investment-charges.md`
 * section 5.2), for `update()` and for the edit preview alike, so the card a
 * person confirms shows what the commit writes.
 *
 * Every question is a comparison by VALUE against the row as it was stored,
 * because the forms resend every field:
 *
 * - the total changed: it is the fact, stored as given; the price is kept when
 *   the same edit changed it and the two agree, and derived otherwise;
 * - the quantity, the price or the action changed, and not the total: the
 *   total is derived from them;
 * - only the charges changed: the principal is held, so the total moves by
 *   exactly the change in the charges and the price is left alone, unless the
 *   request states the total its own figures come to, which then stands;
 * - nothing changed: neither figure is touched. A price is a rounded
 *   quotient, and an imported row may hold none at all, so re-deriving here
 *   would replace a stored fact with something else.
 *
 * `next` is the row once the request's fields are applied; `stated` is what
 * the request itself sent (`undefined` for a field it did not mention).
 */
export function resolveEditedInvestmentAmounts(input: {
  prior: {
    action: InvestmentAction | string;
    quantity?: number | string | null;
    price?: number | string | null;
    commission?: number | string | null;
    totalAmount?: number | string | null;
  };
  next: InvestmentAmountInput;
  stated: {
    quantity?: number | string | null;
    price?: number | string | null;
    totalAmount?: number | string | null;
  };
}): EditedInvestmentAmounts {
  const { prior, next, stated } = input;
  const nextPrice =
    next.price === null || next.price === undefined ? null : Number(next.price);
  const nextCommission = roundMoney(num(next.commission), MONEY_SCALE);
  const priorCommission = roundMoney(num(prior.commission), MONEY_SCALE);

  const quantityChanged =
    stated.quantity !== undefined &&
    num(stated.quantity) !== num(prior.quantity);
  const priceChanged =
    stated.price !== undefined && num(stated.price) !== num(prior.price);
  // At the column's own scale: a stored commission may carry more places than
  // a request can state.
  const commissionChanged = nextCommission !== priorCommission;
  const totalChanged =
    stated.totalAmount !== undefined &&
    num(stated.totalAmount) !== num(prior.totalAmount);
  const flags = {
    quantityChanged,
    priceChanged,
    commissionChanged,
    totalChanged,
  };

  if (
    totalChanged &&
    baseInvestmentAction(next.action) !== InvestmentAction.MISC_EXPENSE
  ) {
    const amounts = resolveInvestmentAmounts({
      action: next.action,
      quantity: next.quantity,
      price: priceChanged ? nextPrice : null,
      commission: nextCommission,
      totalAmount: stated.totalAmount,
    });
    return {
      ...flags,
      totalAmount: amounts.totalAmount,
      price: amounts.price ?? nextPrice,
      rederived: true,
    };
  }
  if (
    quantityChanged ||
    priceChanged ||
    totalChanged ||
    // A different action puts the commission on the other side of the total,
    // so the row's figure is no longer the one it was stored with.
    next.action !== prior.action
  ) {
    return {
      ...flags,
      totalAmount: deriveInvestmentTotal({
        ...next,
        commission: nextCommission,
      }),
      price: nextPrice,
      rederived: true,
    };
  }
  if (commissionChanged) {
    // A stated total equal to the stored one is usually a form resending it
    // beside the new charges. One the new charges, the quantity and the price
    // come to exactly is what the person asked for: they replaced a recorded
    // total those figures did not reproduce (issue #3427), and holding the
    // principal would move it off the figure they approved.
    if (
      stated.totalAmount !== undefined &&
      deriveInvestmentTotal({ ...next, commission: nextCommission }) ===
        roundMoney(num(stated.totalAmount))
    ) {
      return {
        ...flags,
        totalAmount: num(prior.totalAmount),
        price: nextPrice,
        rederived: true,
      };
    }
    return {
      ...flags,
      totalAmount: totalWithChargesChanged(
        next.action,
        num(prior.totalAmount),
        priorCommission,
        nextCommission,
      ),
      price: nextPrice,
      rederived: true,
    };
  }
  return {
    ...flags,
    totalAmount: num(prior.totalAmount),
    price: nextPrice,
    rederived: false,
  };
}
