/**
 * Why a projected balance could not be worked out, as a closed set so the copy
 * can be actionable rather than "unavailable" (issue #1247).
 *
 *  - `unresolvedSettlementRate` -- a scheduled investment whose current
 *    settlement exchange rate is unknown. Fixable: refresh rates on the
 *    Currencies page, or check the security's and settlement account's currency.
 *  - `crossCurrencyTransfer` -- a scheduled transfer arriving from an account in
 *    another currency. The amount that lands here is resolved when it posts, so
 *    the projection cannot state it in advance.
 *  - `unknownEstimate` -- an estimated bill (issue #2096) whose estimate is
 *    unknown: no payment to estimate from, or, with a pair, a payment in a
 *    currency with no current rate.
 *  - `unknownLoanPrincipal` -- a loan bill whose principal for an occurrence is
 *    not stated, so the credit to the loan account (`accountName`) is unknown.
 */
export type BalanceForecastGapReason =
  | 'unresolvedSettlementRate'
  | 'crossCurrencyTransfer'
  | 'unknownEstimate'
  | 'unknownLoanPrincipal';

/** One schedule the projection could not price, and why. */
export interface BalanceForecastGap {
  scheduledTransactionId: string;
  name: string;
  reason: BalanceForecastGapReason;
  fromCurrency: string | null;
  toCurrency: string | null;
  /** The account whose credit is unknown, for `unknownLoanPrincipal`. */
  accountName?: string | null;
}

/**
 * The overdue occurrences a projection applied on its first day, tomorrow
 * (discussion #1784): due before today, neither posted nor skipped.
 */
export interface BalanceForecastOverdue {
  date: string;
  count: number;
  /** Their signed net effect on the account. */
  amount: number;
}

/**
 * One scheduled occurrence a balance forecast applied to the account (issue
 * #3131): what the Transactions register lists as a projected row.
 */
export interface AppliedForecastOccurrence {
  scheduledTransactionId: string;
  name: string;
  /** The recurrence slot: the key an override for this occurrence is stored under. */
  originalDate: string;
  /** The date the occurrence falls on (an override's date when one moved it). */
  occurrenceDate: string;
  /** The day the series applied it: `occurrenceDate`, or tomorrow for one already due. */
  appliedOn: string;
  /** Fell due before today and was neither posted nor skipped. */
  overdue: boolean;
  /** Its signed effect on this account's balance, in the account's currency. */
  amount: number;
  /** The category it would post under: its override's own, else the schedule's. */
  categoryId: string | null;
  /** The memo it would post with: its override's own, else the schedule's. */
  description: string | null;
  /** Whether it would post as a split, by its override where one decides. */
  isSplit: boolean;
}

/** A projected balance series from GET /accounts/:id/balance-forecast. */
export interface BalanceForecast {
  accountId: string;
  currencyCode: string;
  /**
   * When `complete` is false this holds only today's anchor: a running balance is
   * cumulative, so one occurrence nobody can price makes every point after it
   * wrong. Do not draw the forward line from it, and do not read its last point
   * as a projection -- that is today's balance wearing a projection's label.
   */
  points: Array<{ date: string; balance: number }>;
  /** False when any occurrence inside the horizon could not be priced. */
  complete: boolean;
  /** The schedules behind an incomplete forecast, so the UI can say which. */
  gaps: BalanceForecastGap[];
  /**
   * `null` when nothing was overdue or the projection was withheld; absent from
   * a backend that predates the field, which carried nothing overdue.
   */
  overdue?: BalanceForecastOverdue | null;
  /**
   * The occurrences behind the points, at the amounts they moved the line by.
   * Empty when the series is withheld; absent from an older backend.
   */
  occurrences?: AppliedForecastOccurrence[];
}
