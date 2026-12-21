import { roundToDecimals } from '@/lib/format';
import type {
  EmployeeOptionExerciseForm,
  EmployeeOptionTaxKind,
  ExerciseEmployeeOptionData,
} from '@/types/employee-options';

/**
 * The arithmetic of exercising employee options (docs/specs/stock-options.md,
 * sections 8 and 10), restated for the read-only summary of the exercise form.
 * The server writes the rows; these figures are what it will write, worked from
 * the same inputs, so the person sees the cash and the basis before saving.
 */

/** What the form holds, as numbers; an empty field is `undefined`, never 0. */
export interface ExerciseInputs {
  form: EmployeeOptionExerciseForm;
  taxKind: EmployeeOptionTaxKind | null;
  quantity: number;
  strike: number;
  marketPrice: number;
  commission: number;
  salePrice: number;
  sharesSold: number;
  withholding: number;
}

export interface ExerciseFigures {
  /** Strike times the options exercised. */
  costAtStrike: number;
  /** The spread over the strike times the options; shown as a taxable benefit for NSO. */
  spread: number;
  /** What the BUY carries into the stock's basis: the spread for NSO, 0 for ISO. */
  basisAdjustment: number;
  cashOut: number;
  cashIn: number;
  /** Cash in less cash out. */
  netCash: number;
  sharesKept: number;
  /** Basis of the shares kept; null when none are kept. */
  keptBasis: number | null;
}

const round8 = (value: number) => roundToDecimals(value, 8);

/**
 * The shares a sell to cover sells by default: enough to pay the strike, the
 * commission and the withholding at the sale price, rounded up to a whole
 * share. Null while the sale price is unknown or not positive.
 */
export function defaultSharesSold(input: {
  strike: number;
  quantity: number;
  commission: number;
  withholding: number;
  salePrice: number | undefined;
}): number | null {
  const { strike, quantity, commission, withholding, salePrice } = input;
  if (salePrice === undefined || !(salePrice > 0)) return null;
  return Math.ceil(round8((strike * quantity + commission + withholding) / salePrice));
}

/** The figures the exercise summary shows. */
export function exerciseFigures(input: ExerciseInputs): ExerciseFigures {
  const { form, taxKind, quantity, strike, marketPrice, commission, salePrice, sharesSold, withholding } = input;
  const costAtStrike = round8(strike * quantity);
  const spread = round8(quantity * (marketPrice - strike));
  const basisAdjustment = taxKind === 'ISO' ? 0 : spread;
  // The basis of the shares bought: the strike, the spread (NSO), and the
  // commission when it sits on the BUY.
  const buyCommission = form === 'HOLD' ? commission : 0;
  const basisTotal = round8(costAtStrike + buyCommission + basisAdjustment);

  let cashOut = costAtStrike + buyCommission;
  let cashIn = 0;
  let sold = 0;
  if (form === 'SAME_DAY_SALE') {
    sold = quantity;
    cashIn = salePrice * sold - commission;
  } else if (form === 'SELL_TO_COVER') {
    sold = sharesSold;
    cashIn = salePrice * sold - commission;
    cashOut += withholding;
  }
  cashOut = round8(cashOut);
  cashIn = round8(cashIn);
  const sharesKept = round8(quantity - sold);
  return {
    costAtStrike,
    spread,
    basisAdjustment,
    cashOut,
    cashIn,
    netCash: round8(cashIn - cashOut),
    sharesKept,
    keptBasis: sharesKept > 0 && quantity > 0 ? round8((basisTotal / quantity) * sharesKept) : null,
  };
}

/** What the exercise form sends; numbers the person did not enter are left out. */
export function buildExercisePayload(input: {
  accountId: string;
  transactionDate: string;
  quantity: number;
  form: EmployeeOptionExerciseForm;
  marketPrice: number;
  settlementAccountId: string;
  fundingAccountId: string;
  /** Only when the cash account's currency differs from the stock's. */
  exchangeRate?: number;
  commission: number | undefined;
  salePrice: number | undefined;
  sharesSold: number | undefined;
  withholdingAmount: number | undefined;
  withholdingCategoryId: string;
}): ExerciseEmployeeOptionData {
  const payload: ExerciseEmployeeOptionData = {
    accountId: input.accountId,
    transactionDate: input.transactionDate,
    quantity: input.quantity,
    form: input.form,
    marketPrice: input.marketPrice,
  };
  if (input.settlementAccountId && input.settlementAccountId !== input.accountId) {
    payload.settlementAccountId = input.settlementAccountId;
  }
  if (input.fundingAccountId) payload.fundingAccountId = input.fundingAccountId;
  if (input.exchangeRate !== undefined && input.exchangeRate > 0) payload.exchangeRate = input.exchangeRate;
  if (input.commission !== undefined && input.commission > 0) payload.commission = input.commission;
  if (input.form !== 'HOLD' && input.salePrice !== undefined) payload.salePrice = input.salePrice;
  if (input.form === 'SELL_TO_COVER') {
    if (input.sharesSold !== undefined) payload.sharesSold = input.sharesSold;
    if (input.withholdingAmount !== undefined && input.withholdingAmount > 0) {
      payload.withholdingAmount = input.withholdingAmount;
      if (input.withholdingCategoryId) payload.withholdingCategoryId = input.withholdingCategoryId;
    }
  }
  return payload;
}
