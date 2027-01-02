import { Account } from './account';
import { Payee } from './payee';
import { Category } from './category';
import { Tag } from './tag';
import {
  CreateInvestmentTransactionData,
  InvestmentAction,
  InvestmentTransactionCharge,
  Security,
} from './investment';
import { SplitKind, InvestmentSplitDetails } from './transaction';
import type { ScheduledPayrollDeduction } from './payroll-deduction';
import type { CustomRecurrence } from '@/lib/custom-recurrence';

/**
 * One template fee or tax of a scheduled trade: a posted line's fields
 * without the review marker, which only the migration of posted rows sets.
 */
export type ScheduledInvestmentCharge = Omit<InvestmentTransactionCharge, 'needsReview'>;

/**
 * Every frequency a scheduled transaction can have, ordered shortest period
 * first -- the order the selector renders them in. Mirrors the backend's
 * `FrequencyType` enum (`create-scheduled-transaction.dto.ts`); the stepping
 * maths lives in `@/lib/frequency`.
 *
 * Declared as a const tuple so `z.enum(FREQUENCY_VALUES)` in the form derives
 * from it instead of repeating the list.
 */
export const FREQUENCY_VALUES = [
  'ONCE',
  'DAILY',
  'WEEKLY',
  'BIWEEKLY',
  'EVERY4WEEKS',
  'SEMIMONTHLY',
  'MONTHLY',
  'EVERY2MONTHS',
  'QUARTERLY',
  'EVERY4MONTHS',
  'SEMIANNUAL',
  'YEARLY',
  'EVERY2YEARS',
  'CUSTOM',
] as const;

export type FrequencyType = (typeof FREQUENCY_VALUES)[number];

export interface ScheduledTransactionSplit {
  id: string;
  scheduledTransactionId: string;
  kind?: SplitKind;
  categoryId: string | null;
  category: Category | null;
  transferAccountId: string | null;
  transferAccount: Account | null;
  amount: number;
  memo: string | null;
  tags?: Tag[];
  // Investment-split fields
  investmentAction?: InvestmentAction | null;
  /** The brokerage account the line trades in; null for the linked one. */
  investmentBrokerageAccountId?: string | null;
  investmentSecurityId?: string | null;
  investmentSecurity?: Security | null;
  investmentQuantity?: number | null;
  investmentPrice?: number | null;
  investmentCommission?: number | null;
  investmentExchangeRate?: number | null;
  // Currency pair the stored rate was resolved for (issue #1167), server-derived.
  investmentExchangeRateFromCurrency?: string | null;
  investmentExchangeRateToCurrency?: string | null;
  /**
   * An investment line's template charge lines and income category
   * (docs/specs/investment-charges.md 2.4); `investmentCommission` is the
   * lines' sum.
   */
  investmentCharges?: ScheduledInvestmentCharge[];
  investmentIncomeCategoryId?: string | null;
  investmentIncomeCategory?: { id: string; name: string } | null;
  createdAt: string;
}

/**
 * Why an estimated schedule's amount is what it is, or unknown
 * (docs/specs/scheduled-amount-estimate.md section 5).
 */
export type ScheduleAmountEstimateStatus =
  | 'estimated'
  | 'no-basis'
  | 'no-history'
  | 'missing-rate';

/** One month of a schedule's history estimate. */
export interface EstimatedMonth {
  amount: number;
  /**
   * `seasonal`: the same calendar month's payments; `recent`: the newest
   * three; `balance`: what a transfer's destination owes raised it (issue #2164);
   * `projected`: that, plus the spending still expected before the card's
   * open statement cycle closes.
   */
  basis: 'seasonal' | 'recent' | 'balance' | 'projected';
  /**
   * A foreign-currency bill's estimate in the biller's currency, the figure
   * `amount` (in the account's) is converted from (issue #2458); absent
   * otherwise.
   */
  originalAmount?: number;
}

/**
 * The occurrences a transfer's balance floor governs (issue #2164): one due
 * after `after` (exclusive) and on or before `through` reads its month from
 * `months`, the history estimate already raised to what the destination owes.
 */
export interface EstimateFloor {
  after: string;
  through: string;
  months: Record<string, EstimatedMonth>;
}

/**
 * The history estimate of an estimated schedule, as the list read sends it
 * (issue #2096). `months` holds one per-occurrence amount per `YYYY-MM`, from
 * the month before today for two years; a month it does not hold is unknown.
 * Read it through `estimatedOccurrenceAmount`, never directly.
 */
export interface ScheduleAmountEstimate {
  status: ScheduleAmountEstimateStatus;
  currencyCode: string;
  /**
   * A foreign-currency bill's currency, each month's `originalAmount`'s
   * (issue #2458); null otherwise, absent from an older server.
   */
  originalCurrencyCode?: string | null;
  /** The rate `originalAmount` was converted at, account units per biller unit. */
  exchangeRate?: number | null;
  months: Record<string, EstimatedMonth>;
  /** `null` when withheld: a delegate is not told how often the owner paid. */
  paymentCount: number | null;
  /**
   * How many of those payments set the figure; `null` when withheld, absent
   * from an older server.
   */
  levelPaymentCount?: number | null;
  /**
   * Which payments set the figure: `year`, every payment of the last 12
   * months (no season, no trend); `recent`, the newest three. Absent from an
   * older server, whose text then names only the payment count.
   */
  levelRule?: 'year' | 'recent' | null;
  /** Whether the history varies by season; absent from an older server. */
  seasonal?: boolean;
  latestPaymentDate: string | null;
  /** The year-over-year growth applied, or null when the history shows no trend. */
  growthRate: number | null;
  historyMonths: number;
  missingPair: { from: string; to: string } | null;
  /** A transfer's balance floors; empty (or absent from an older server) otherwise. */
  floors?: EstimateFloor[];
}

export interface ScheduledTransaction {
  id: string;
  userId: string;
  accountId: string;
  account: Account | null;
  name: string;
  payeeId: string | null;
  payee: Payee | null;
  payeeName: string | null;
  categoryId: string | null;
  category: Category | null;
  amount: number;
  currencyCode: string;
  // Foreign-currency entry. When originalCurrencyCode is set, originalAmount is
  // the fixed amount the biller charges in that currency and `amount` is the
  // account-currency estimate derived from it at exchangeRate -- refreshed
  // daily from the latest rate, and re-derived for the posting date on posting.
  originalAmount: number | null;
  originalCurrencyCode: string | null;
  exchangeRate: number;
  description: string | null;
  referenceNumber: string | null;
  /** Where the bill is paid: an absolute http(s) address, or null. */
  paymentWebsite?: string | null;
  frequency: FrequencyType;
  /** The rule when `frequency` is `CUSTOM`, else null (docs/specs/custom-recurrence.md). */
  customRecurrence?: CustomRecurrence | null;
  nextDueDate: string;
  startDate: string;
  endDate: string | null;
  occurrencesRemaining: number | null;
  totalOccurrences: number | null;
  isActive: boolean;
  autoPost: boolean;
  // Every occurrence without an amount-stating override is priced from the
  // payee and category's payment history (issue #2096); `amount` is then only
  // the server's snapshot and `amountEstimate` the figures. Absent on an older
  // backend, which never estimates.
  amountIsEstimated?: boolean;
  amountEstimate?: ScheduleAmountEstimate | null;
  reminderDaysBefore: number;
  lastPostedDate: string | null;
  isSplit: boolean;
  isTransfer: boolean;
  transferAccountId: string | null;
  transferAccount: Account | null;
  isInvestment: boolean;
  investmentAction: InvestmentAction | null;
  investmentSecurityId: string | null;
  investmentSecurity: Security | null;
  investmentFundingAccountId: string | null;
  investmentFundingAccount: Account | null;
  investmentQuantity: number | null;
  investmentPrice: number | null;
  /** The sum of `investmentCharges` (docs/specs/investment-charges.md 2.4). */
  investmentCommission: number | null;
  /**
   * The trade's template fees and taxes, posted as each occurrence's charge
   * lines. Absent from a backend that predates them.
   */
  investmentCharges?: ScheduledInvestmentCharge[];
  /** The Income category a scheduled distribution's gross is reported under. */
  investmentIncomeCategoryId?: string | null;
  investmentIncomeCategory?: { id: string; name: string } | null;
  investmentTotalAmount: number | null;
  investmentExchangeRate: number | null;
  // Currency pair the stored rate was resolved for (issue #1167), server-derived.
  investmentExchangeRateFromCurrency?: string | null;
  investmentExchangeRateToCurrency?: string | null;
  // Read-only, server-resolved FX rate the cash-flow forecast must use for this
  // investment schedule (issue #1167) -- resolved through the same settlement
  // pair + FX path as posting, never the stale persisted `investmentExchangeRate`.
  // `1` for same-currency, a number for a resolvable cross-currency pair, `null`
  // when the current rate is unknown (forecast then shows the projection as
  // unavailable rather than inventing a rate). Absent/`null` for non-investment.
  investmentForecastExchangeRate?: number | null;
  // Read-only, server-resolved effective *total* the cash-flow forecast must use
  // for a split-investment schedule (issue #1167) -- the base splits re-summed
  // with each investment split's current FX rate, so the forecast matches what
  // posting would book rather than the stale stored `amount`. A number when every
  // investment split's current rate is known, `null` when any is unknown (forecast
  // then shows the projection as unavailable). Absent/`null` for schedules that
  // carry no investment splits.
  investmentForecastAmount?: number | null;
  // Read-only, server-resolved: the cash amount this schedule's un-overridden
  // occurrences would post TODAY, in `effectiveCurrencyCode` (issue #1247).
  //
  // This is the one figure every surface presenting or aggregating a scheduled
  // occurrence's money must read. `amount` is a snapshot taken at whatever FX
  // rate was current when it was written, so for an FX-sensitive schedule (a
  // top-level investment, or a split parent carrying an investment line) it can
  // be stale by the drift since -- which is how one schedule came to read
  // 1,500 CAD on five screens and 1,350 CAD on the forecast that predicts its
  // posting.
  //
  // `null` (with `effectiveAmountComplete` false) means the current amount
  // cannot be determined -- render it as unavailable, or withhold the total it
  // belongs to. It NEVER means "fall back to `amount`". Read the flag as
  // `=== false` and the amount as `== null`: absent is an older backend that did
  // not compute it, which is "no information", not "known good".
  //
  // For a top-level investment schedule `effectiveCurrencyCode` is the
  // *settlement* account's currency (the cash lands there), which may differ
  // from `currencyCode` (the brokerage account's).
  effectiveAmount?: number | null;
  effectiveAmountComplete?: boolean;
  effectiveCurrencyCode?: string;
  // The signed amount that decides DIRECTION, or `null` when the direction is not
  // derivable (an unpriceable mixed-sign split posts either way). Absent means an
  // older backend, which is no information -- `occurrenceKind` then falls back as
  // it always did.
  effectiveDirectionAmount?: number | null;
  // Read-only, server-resolved: the account whose balance `effectiveAmount`
  // actually moves. For an investment schedule that is the SETTLEMENT account
  // (the named funding account, or the brokerage's linked cash account), not
  // `accountId`, which is the brokerage. Absent means an older backend, and the
  // client derives the same answer from the funding/linked account it already
  // holds (`occurrenceSettlementAccountId`); it is never a licence to project
  // onto `accountId`, which charged the brokerage for cash it never moved
  // (issue #1247).
  settlementAccountId?: string;
  // Read-only, server-resolved: the payroll deduction rules on this bill with
  // their figures as of today (docs/specs/payroll-deductions.md section 5.3).
  // The forecast spends `yearlyMaximum` less `paidToDate`, clamped as the
  // server's `remaining` is, and re-derives neither. Absent on an older backend; empty for a bill without a rule.
  payrollDeductions?: ScheduledPayrollDeduction[];
  // Read-only, server-resolved: what the next occurrence of a bill with such a
  // rule pays, its override and the yearly maximums applied; `null` when unknown.
  // Read it through `nextOccurrenceEffectiveAmount`. The forecast starts from
  // `effectiveAmount` and applies the rules itself. Absent for every other bill.
  nextOccurrenceAmount?: number | null;
  tagIds?: string[];
  splits?: ScheduledTransactionSplit[];
  overrideCount?: number;
  nextOverride?: ScheduledTransactionOverride | null;
  // Read-only, server-resolved: the next occurrence is posted automatically
  // once due, by the schedule's setting or that occurrence's own choice. Read
  // it through `nextOccurrenceAutoPosts`; absent on an older backend.
  nextOccurrenceAutoPosts?: boolean;
  // Read-only, on the single-bill read only: the bill auto-posts, or an
  // upcoming occurrence's override opts in. Absent elsewhere and on an older
  // backend: read the bill's `autoPost` then.
  anyOccurrenceAutoPosts?: boolean;
  futureOverrides?: ScheduledTransactionOverride[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateScheduledTransactionSplitData {
  splitKind?: SplitKind;
  categoryId?: string;
  transferAccountId?: string;
  investment?: InvestmentSplitDetails;
  amount: number;
  memo?: string;
  tagIds?: string[];
}

export interface CreateScheduledTransactionData {
  accountId: string;
  name: string;
  payeeId?: string;
  payeeName?: string;
  categoryId?: string;
  amount: number;
  currencyCode: string;
  originalAmount?: number | null;
  originalCurrencyCode?: string | null;
  exchangeRate?: number;
  description?: string | null;
  referenceNumber?: string | null;
  /** A bare domain is stored with https; "" or null clears it. */
  paymentWebsite?: string | null;
  frequency: FrequencyType;
  /** Required when `frequency` is `CUSTOM`; null clears it. */
  customRecurrence?: CustomRecurrence | null;
  nextDueDate: string;
  startDate?: string;
  endDate?: string | null;
  occurrencesRemaining?: number | null;
  isActive?: boolean;
  autoPost?: boolean;
  amountIsEstimated?: boolean;
  reminderDaysBefore?: number;
  isTransfer?: boolean;
  transferAccountId?: string;
  isInvestment?: boolean;
  investmentAction?: InvestmentAction;
  // Nullable so an action whose UI has no security field (INTEREST) can send an
  // explicit null to clear a security hidden by an earlier edit (issue #1154).
  investmentSecurityId?: string | null;
  // Nullable so an edit away from BUY/SELL can send an explicit null that clears
  // the stored funding account, rather than omitting the key and leaving the
  // stale value in place (issue #1154).
  investmentFundingAccountId?: string | null;
  investmentQuantity?: number;
  investmentPrice?: number;
  /** The legacy single figure; the form sends `investmentCharges` instead. */
  investmentCommission?: number;
  /** Replaces the template lines, in order; omitted, they are left alone. */
  investmentCharges?: NonNullable<CreateInvestmentTransactionData['charges']>;
  /** An Income category for a distribution; null clears it. */
  investmentIncomeCategoryId?: string | null;
  investmentTotalAmount?: number;
  investmentExchangeRate?: number;
  splits?: CreateScheduledTransactionSplitData[];
  tagIds?: string[];
}

export interface UpdateScheduledTransactionData
  extends Partial<CreateScheduledTransactionData> {
  // Update-only marker (issue #1167 R11-F1): set true when the user actually
  // re-enters the parent investment FX rate, so the server stamps the current
  // settlement pair even when the value equals the stored one. The form resends
  // the whole object, so numeric equality alone cannot distinguish an explicit
  // re-entry from a passive round-trip. No shipping form emits the parent
  // `investmentExchangeRate` yet, so nothing sends this today; it exists so a
  // future caller can express the intent rather than silently re-blessing a
  // stale rate.
  investmentExchangeRateExplicit?: boolean;
  /** Edited occurrences the reader chose to replace with the schedule, removed with the save. */
  removeOverrideIds?: string[];
}

// ==================== Override Types ====================

export interface OverrideSplit {
  // Stable id of this override split, server-generated (issue #1167 F4). Returned
  // in the read model and echoed back as `sourceSplitId` on edit/post so the
  // server correlates FX-rate provenance by identity, not by matching values.
  id?: string;
  splitKind?: SplitKind;
  categoryId: string | null;
  transferAccountId?: string | null;
  investment?: InvestmentSplitDetails;
  amount: number;
  // What a cross-currency transfer line is stated to credit its target,
  // unsigned, in the target's currency. Sent on write; the pair it belongs to
  // is derived by the server and only ever read back (a request naming it is
  // refused).
  transferTargetAmount?: number | null;
  transferTargetFromCurrency?: string | null;
  transferTargetToCurrency?: string | null;
  memo?: string | null;
  // Set by the client on write to name the source split this row continues.
  sourceSplitId?: string;
  // Set for a newly added investment line (no `sourceSplitId`) so the server
  // stamps the current settlement pair for its rate instead of re-resolving it
  // as an unidentified legacy row (issue #1167 R8-F2).
  rateExplicit?: boolean;
}

export interface ScheduledTransactionOverride {
  id: string;
  scheduledTransactionId: string;
  originalDate: string; // The original calculated occurrence date this override replaces
  overrideDate: string; // The actual date for this occurrence (may differ if date was changed)
  amount: number | null;
  categoryId: string | null;
  category?: Category | null;
  description: string | null;
  isSplit: boolean | null;
  splits: OverrideSplit[] | null;
  investmentQuantity: number | null;
  investmentPrice: number | null;
  investmentTotalAmount: number | null;
  // This occurrence's auto-post choice: null follows the schedule, true posts
  // it automatically, false leaves it for manual posting. Absent from an
  // older server's response, which reads as null.
  autoPost?: boolean | null;
  // Read-only, server-resolved effective total this override would post today
  // when it carries investment splits (issue #1167 F5-2) -- its base splits
  // re-summed at current FX, so the forecast projects what posting would book
  // rather than the stale stored `amount`. `null` when the override has no
  // investment split (forecast uses `amount`) or when any line's current rate is
  // unknown (forecast withholds this occurrence).
  investmentForecastAmount?: number | null;
  // The cash amount THIS occurrence would post today (issue #1247), resolved
  // server-side with the same override-then-base precedence the posting applies.
  // `null` with `effectiveAmountComplete` false means unknown -- never a licence
  // to read `amount`. Its currency is the parent's `effectiveCurrencyCode`.
  effectiveAmount?: number | null;
  effectiveAmountComplete?: boolean;
  /** As on the schedule: `null` is "direction not derivable", absent is "not said". */
  effectiveDirectionAmount?: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateScheduledTransactionOverrideData {
  originalDate: string; // The original calculated occurrence date being overridden
  overrideDate: string; // The actual date for this occurrence
  amount?: number | null;
  categoryId?: string | null;
  description?: string | null;
  isSplit?: boolean | null;
  splits?: OverrideSplit[] | null;
  investmentQuantity?: number | null;
  investmentPrice?: number | null;
  investmentTotalAmount?: number | null;
  autoPost?: boolean | null;
}

export interface UpdateScheduledTransactionOverrideData {
  // Moving the occurrence's date updates the existing override in place, so its
  // split identities and FX provenance survive (issue #1167 R10-F3).
  overrideDate?: string;
  amount?: number | null;
  categoryId?: string | null;
  description?: string | null;
  isSplit?: boolean | null;
  splits?: OverrideSplit[] | null;
  investmentQuantity?: number | null;
  investmentPrice?: number | null;
  investmentTotalAmount?: number | null;
  autoPost?: boolean | null;
}

/**
 * The next-installment projection anchor for a loan account (issue #1253):
 * the next scheduled installment's due date and the debt measured from the
 * server's ledger through that date -- the same balance boundary the
 * scheduled bill's interest is calculated from. Both fields are null when
 * the loan has no active scheduled payment.
 */
export interface LoanProjectionAnchor {
  nextDueDate: string | null;
  debt: number | null;
}

/**
 * Why a projected loan occurrence's figures are unknown, and so where the
 * reader repairs it (`docs/specs/scheduled-loan-installment-pricing.md` 8.4).
 */
export type LoanOccurrenceMissing =
  /** No rate is recorded at `date`: the loan's rate history. */
  | { kind: 'rate'; date: string }
  /** A payment frequency the pricing cannot count: the loan's frequency. */
  | { kind: 'cadence'; frequency: string }
  /** The override's lines are not principal, interest and extra principal. */
  | { kind: 'override-lines'; overrideId: string }
  /** The override states an amount for a date by which the debt is settled. */
  | { kind: 'override-on-settled-debt'; overrideId: string }
  /** An earlier occurrence's figures are unknown, so this one's debt is. */
  | { kind: 'earlier-occurrence'; originalDate: string };

/**
 * One occurrence of a loan bill, priced at its own due date by the server
 * (spec 8.1). Money is unsigned and booked in the minor unit; `null` is
 * unknown, never zero, and `missing` says why.
 */
/** One mortgage fee line of a projected occurrence: unsigned, in the minor unit. */
export interface LoanOccurrenceFee {
  categoryId: string;
  amount: number;
}

export interface LoanOccurrence {
  /** The recurrence slot: the occurrence's identity. */
  originalDate: string;
  /** The date it falls on: an override's date when one moved it. */
  dueDate: string;
  overrideId: string | null;
  amount: number | null;
  principal: number | null;
  interest: number | null;
  extraPrincipal: number | null;
  /**
   * The bill's mortgage fee lines (docs/specs/mortgage-fees.md section 6),
   * one per fee by category; `amount` includes them. Null when unknown;
   * absent from an older server's answer.
   */
  fees?: LoanOccurrenceFee[] | null;
  /**
   * The accrued interest the bill does not cover: capitalized into the debt
   * through a negative `principal`. 0 when covered, null when unknown; absent
   * from an older server's answer.
   */
  unpaidInterest?: number | null;
  annualRate: number | null;
  debtBefore: number | null;
  complete: boolean;
  missing: LoanOccurrenceMissing | null;
}

/**
 * `GET /scheduled-transactions/:id/loan-occurrences`. `occurrences` is empty
 * unless `status` is `priced`; for the other two the bill is not one the loan
 * pricing re-prices, and its stored figures are what the posting moves.
 */
export interface LoanOccurrencesProjection {
  scheduledTransactionId: string;
  loanAccountId: string | null;
  status: 'priced' | 'not-a-loan' | 'declined';
  currencyCode: string;
  occurrences: LoanOccurrence[];
}

/** One projected loan occurrence with the loan its lines pay, as the editor opens it. */
export interface SelectedLoanOccurrence {
  loanAccountId: string | null;
  occurrence: LoanOccurrence;
}

export interface PostScheduledTransactionData {
  // The occurrence the user is posting (`occurrencePin`): the server refuses
  // with 409 once it is no longer the due one.
  expectedOccurrenceDate: string;
  expectedOverrideId: string | null;
  transactionDate?: string;
  amount?: number | null;
  // Foreign-currency schedules only: the amount in the entry currency for this
  // posting, and the rate to convert it at (defaults to the rate stored for the
  // posting date).
  originalAmount?: number | null;
  exchangeRate?: number | null;
  categoryId?: string | null;
  description?: string | null;
  referenceNumber?: string;
  isSplit?: boolean;
  splits?: OverrideSplit[];
  investmentQuantity?: number;
  investmentPrice?: number;
  investmentTotalAmount?: number;
}

/**
 * One occurrence of one schedule, as the server sends it
 * (`GET /scheduled-transactions/occurrences`, issue #1247).
 *
 * `amount` is already the effective amount for THIS occurrence -- the override's
 * when one governs it, the schedule's otherwise -- so there is no base-versus-
 * override choice left to make on the client, and no persisted snapshot in the
 * payload to reach for. `null` (with `amountComplete` false) means the current
 * amount cannot be determined: render `UnknownAmount` and withhold any total
 * containing it.
 *
 * `originalDate` is the recurrence slot (the occurrence's identity, and what an
 * override edit addresses); `dueDate` is when it actually falls.
 */
export interface ScheduledOccurrence {
  scheduledTransactionId: string;
  originalDate: string;
  dueDate: string;
  amount: number | null;
  amountComplete: boolean;
  /**
   * The signed amount that decides this occurrence's direction, or `null` when it
   * cannot be derived (an unpriceable mixed-sign split posts on either side of
   * zero). Read it through `occurrenceKind` -- never substitute the schedule's
   * stored amount for a `null`.
   */
  directionAmount: number | null;
  currencyCode: string;
  overrideId: string | null;
  /** True when an override moved this occurrence off its recurrence slot. */
  moved: boolean;
  /**
   * `amount` is the schedule's history estimate for this month (issue #2096).
   * Absent on an older backend, which never estimates.
   */
  estimated?: boolean;
  /**
   * This occurrence is posted automatically once due, by the schedule's setting
   * or its own override's choice. Absent on an older backend: read the
   * schedule's `autoPost` then.
   */
  autoPosts?: boolean;
  accountId: string;
  transferAccountId: string | null;
  isTransfer: boolean;
}

/**
 * A What If plan to store (docs/specs/bills-what-if.md section 8): the changes,
 * and the schedules they touch as this page read them. The server refuses the
 * whole request with 409 when any of those has changed since.
 */
export interface ApplyWhatIfData {
  seen: {
    id: string;
    updatedAt: string;
    nextDueDate: string;
    overrides: { id: string; updatedAt: string }[];
  }[];
  scheduleChanges: {
    scheduledTransactionId: string;
    from: string;
    stop: boolean;
    amount: number | null;
    firstDate: string | null;
    frequency: FrequencyType | null;
  }[];
  occurrenceChanges: {
    scheduledTransactionId: string;
    slots: string[];
    skip: boolean;
    amount: number | null;
    shiftDays: number | null;
  }[];
  newSchedules: {
    id: string;
    name: string;
    accountId: string;
    transferAccountId: string | null;
    categoryId: string | null;
    amount: number;
    date: string;
    frequency: FrequencyType;
    payments: number | null;
  }[];
}

/** The ids of the schedules an apply changed and created. */
export interface AppliedWhatIf {
  changed: string[];
  created: string[];
}
