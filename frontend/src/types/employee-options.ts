/**
 * Employee stock options (docs/specs/stock-options.md, sections 6.4 and 8):
 * the summary `GET /securities/employee-options` answers, and the bodies of
 * the grant and exercise writes. Amounts are numbers in the grant's currency;
 * counts are option units.
 */

export type EmployeeOptionTaxKind = 'NSO' | 'ISO';

/**
 * Why a grant's intrinsic value is unknown; null when it is known. The first
 * that applies, in this order.
 */
export type EmployeeOptionMissingReason =
  | 'NO_UNDERLYING'
  | 'CURRENCY_MISMATCH'
  | 'NO_STRIKE'
  | 'NO_PRICE';

export interface EmployeeOptionGrantSummary {
  securityId: string;
  /** The investment account holding the grant's rows. */
  accountId: string;
  accountName: string;
  name: string;
  symbol: string;
  currencyCode: string;
  grantDate: string | null;
  strikePrice: number | null;
  expirationDate: string | null;
  taxKind: EmployeeOptionTaxKind | null;
  /**
   * The company stock. `currencyCode` is the currency its price is in; absent
   * from a server that predates it.
   */
  underlying: { id: string; symbol: string; name: string; currencyCode?: string } | null;
  granted: number;
  vested: number;
  exercised: number;
  expired: number;
  /** granted - exercised - expired */
  outstanding: number;
  vestedOutstanding: number;
  unvested: number;
  /** The first vest after the summary's day. */
  nextVest: { date: string; quantity: number } | null;
  underlyingPrice: number | null;
  /** The newest close on or before the summary's day. */
  underlyingPriceDate: string | null;
  vestedIntrinsicValue: number | null;
  unvestedIntrinsicValue: number | null;
  valuationComplete: boolean;
  missingReason: EmployeeOptionMissingReason | null;
}

export interface EmployeeOptionSummaryResponse {
  asOf: string;
  grants: EmployeeOptionGrantSummary[];
}

/** Money's wizard: a first tranche, then equal tranches every period. */
export interface EmployeeOptionVesting {
  /** Months after the grant date, 0 to 120. */
  firstVestMonths: number;
  /** (0, 100] */
  firstVestPercent: number;
  /** [0, 100]; 0 only when the first tranche is 100. */
  nextVestPercent: number;
  /** 1 monthly, 3 quarterly, 12 yearly; 1 to 120. */
  nextVestPeriodMonths: number;
}

export interface CreateEmployeeOptionGrantData {
  accountId: string;
  name: string;
  symbol?: string;
  underlyingSecurityId: string;
  grantDate: string;
  quantity: number;
  strikePrice: number;
  expirationDate: string;
  taxKind: EmployeeOptionTaxKind;
  vesting: EmployeeOptionVesting;
}

export interface CreateEmployeeOptionGrantResult {
  securityId: string;
  grantTransactionId: string;
  vestTransactionIds: string[];
}

export type EmployeeOptionExerciseForm = 'HOLD' | 'SAME_DAY_SALE' | 'SELL_TO_COVER';

export interface ExerciseEmployeeOptionData {
  accountId: string;
  transactionDate: string;
  quantity: number;
  form: EmployeeOptionExerciseForm;
  marketPrice: number;
  settlementAccountId?: string;
  fundingAccountId?: string;
  /** From the stock's currency into the cash account's, for every leg; only when they differ. */
  exchangeRate?: number;
  commission?: number;
  salePrice?: number;
  sharesSold?: number;
  withholdingAmount?: number;
  withholdingCategoryId?: string;
}

export interface ExerciseEmployeeOptionResult {
  exerciseTransactionId: string;
  legTransactionIds: string[];
}
