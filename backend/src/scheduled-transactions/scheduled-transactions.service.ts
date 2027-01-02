import { assertActionAllowedInSplit } from "../transactions/investment-split-line.util";
import { moveOverrideLineBrokerages } from "./override-line-brokerages";
import {
  lineSettlementAccounts,
  linkedBrokerageOf,
  resolveLineBrokerages,
  storedLineBrokerageId,
} from "../transactions/split-line-brokerage";
import {
  Injectable,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  BadRequestException,
  Inject,
  forwardRef,
  Logger,
} from "@nestjs/common";
import {
  LessThanOrEqual,
  DataSource,
  EntityManager,
  In,
  Repository,
} from "typeorm";
import { Cron } from "@nestjs/schedule";
import {
  ScheduledTransaction,
  FrequencyType,
} from "./entities/scheduled-transaction.entity";
import { ScheduledTransactionSplit } from "./entities/scheduled-transaction-split.entity";
import { SplitKind } from "../transactions/entities/split-kind.enum";
import {
  ScheduledTransactionOverride,
  OverrideSplit,
} from "./entities/scheduled-transaction-override.entity";
import { CreateScheduledTransactionDto } from "./dto/create-scheduled-transaction.dto";
import { UpdateScheduledTransactionDto } from "./dto/update-scheduled-transaction.dto";
import { CreateScheduledTransactionSplitDto } from "./dto/create-scheduled-transaction-split.dto";
import {
  categoryFits,
  fitCategories,
  fitCategory,
} from "../categories/category-fit";
import { clearTransferCategoriesFromOverrides } from "./scheduled-category-fit";
import {
  chargesToPost,
  clearScheduledInvestmentCharges,
  loadScheduledChargeLines,
  namesInvestmentCategory,
  resolveScheduledInvestmentCharges,
  ScheduledChargeResolution,
  writeScheduledInvestmentCharges,
  attachScheduledInvestmentCharges,
  writeScheduledSplitCharges,
} from "./scheduled-investment-charges";
import {
  attachScheduledSplitCharges,
  loadScheduledSplitTemplates,
  matchSplitTemplates,
  OccurrenceSplitLine,
  occurrenceSplitCharges,
  rekeyOverrideSplits,
  resolveScheduledSplitCharges,
  ScheduledSplitTemplate,
  splitsNameInvestmentCategory,
  templateChargesToPost,
  templatesOfSplits,
  withPostedCharges,
} from "./scheduled-split-investment-charges";
import {
  applicableReceivedAmount,
  loadReceivedAmountCurrencies,
} from "./scheduled-split-received-amount";
import { actionTakesIncomeCategory } from "../securities/investment-charges.util";
import { chargeRefusalFormatFor } from "../securities/investment-charge-lines";
import {
  CreateScheduledTransactionOverrideDto,
  UpdateScheduledTransactionOverrideDto,
  OverrideSplitDto,
} from "./dto/scheduled-transaction-override.dto";
import { PostScheduledTransactionDto } from "./dto/post-scheduled-transaction.dto";
import { Tag } from "../tags/entities/tag.entity";
import { AccountsService } from "../accounts/accounts.service";
import { TransactionsService } from "../transactions/transactions.service";
import type { PreparedTransfer } from "../transactions/transaction-transfer.service";
import type { CreateTransferDto } from "../transactions/dto/create-transfer.dto";
import { InvestmentTransactionsService } from "../securities/investment-transactions.service";
import { InvestmentAction } from "../securities/entities/investment-transaction.entity";
import { FUNDING_ACCOUNT_ACTIONS } from "../securities/investment-replay.util";
import {
  Account,
  AccountSubType,
  AccountType,
} from "../accounts/entities/account.entity";
import {
  mortgageTypeOf,
  storesConstantPayment,
} from "../accounts/mortgage-type.util";
import {
  SECURITY_REQUIRED_ACTIONS,
  UNSCHEDULABLE_ACTIONS,
  QUANTITY_PRICE_ACTIONS,
  QUANTITY_ONLY_ACTIONS,
  AMOUNT_ONLY_ACTIONS,
} from "./scheduled-investment-actions";
import {
  delegateOccurrenceAmount,
  delegateReadsWholeSchedule,
} from "./delegate-schedule-view.util";
import {
  ScheduledEffectiveAmountService,
  overrideEffectiveKey,
} from "./scheduled-effective-amount.service";
import { withNextPaychequeAmounts } from "./payroll-occurrence-amounts";
import {
  ResolvedScheduledOccurrence,
  ScheduledOccurrenceService,
  nonTransferAmount,
} from "./scheduled-occurrence.service";
import { ScheduledTransactionOverrideService } from "./scheduled-transaction-override.service";
import {
  LoanOccurrencesProjection,
  ScheduledTransactionLoanService,
} from "./scheduled-transaction-loan.service";
import {
  assertOccurrencePin,
  assertScheduleHasOccurrence,
  OccurrencePin,
} from "./occurrence-pin";
import {
  advanceScheduleCursor,
  claimedSlotsFrom,
  ScheduleCursorChange,
} from "./schedule-cursor";
import { readSchedulePostingContent } from "./schedule-posting-content";
import {
  SCHEDULED_POSTING_ACTION,
  SCHEDULED_POSTING_ENTITY_TYPE,
  RemovedScheduleSnapshot,
  ScheduledPostingMoney,
  ScheduledPostingSnapshot,
  cursorBaseline,
  cursorChangeOf,
  snapshotDeletedSchedule,
  snapshotRemovedSchedule,
} from "./scheduled-posting-history";
import { addDaysYMD, todayInTimezone, todayYMD } from "../common/date-utils";
import { ensureYMD, FREQUENCY_CYCLE_DAYS } from "../common/recurrence";
import { ActionHistoryService } from "../action-history/action-history.service";
import { getUsersByEffectiveTimezone } from "../common/users-by-timezone.util";
import { withSystemContext, withUserContext } from "../common/db/with-context";
import { SystemAlertService } from "../system-alerts/system-alert.service";
import {
  NotificationSeverity,
  NotificationType,
} from "../notification-center/entities/notification.entity";
import {
  lockCategoryOwnerShared,
  acquireAdvisoryLocks,
  LockScope,
  lockAccountsForBalanceWrite,
} from "../common/db/locks";
import { withScopedDb } from "../common/db/scoped-db";
import {
  assertPayeeOwned,
  assertSecurityOwned,
} from "../common/owned-references.util";
import { returnedRows } from "../common/db/query-result";
import { validateSplitAmountSum } from "../common/split-amount.util";
import { roundMoney, sumMoney } from "../common/round.util";
import {
  loadCurrencyPlaces,
  loadCurrencyPlacesForRead,
  moneyDecimalsForCode,
  precisionCurrencyFor,
} from "../common/currency-places.util";
import { assertAmountPrecision } from "../common/amount-precision.util";
import { PayrollDeductionRule } from "../payroll-deductions/entities/payroll-deduction-rule.entity";
import {
  applyPayrollDeductionCaps,
  loadPooledPeerRules,
} from "../payroll-deductions/payroll-deduction-cap";
import {
  loadScheduledPayrollDeductions,
  ScheduledPayrollDeduction,
} from "../payroll-deductions/payroll-deduction-read-model";
import {
  applyFxConversion,
  assertTransactionCurrencyMatchesAccount,
  normalizeFxEntry,
  resolveFxRateOrNull,
  roundFxRate,
} from "../common/fx-entry.util";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import {
  ScheduleAmountEstimate,
  ScheduleAmountEstimateReadModel,
  ScheduleAmountEstimateStatus,
  ScheduleEstimateBasis,
  ScheduledAmountEstimateService,
  estimateBasisOf,
  estimateReadModel,
  estimatedAmountFor,
  estimatedOccurrenceFor,
  occurrenceFollowsEstimate,
} from "./scheduled-amount-estimate.service";
import {
  convertingTotal,
  memoizedRateResolver,
} from "../common/converting-total";
import { resolveUserDefaultCurrency } from "../common/default-currency.util";
import {
  CustomRecurrence,
  customMinGapDays,
} from "../common/custom-recurrence";
import { describeCustomRecurrenceForModel } from "../common/custom-recurrence-describe";
import {
  assertCustomFrequencyAllowed,
  orphanedOverrides,
  resolveCustomRecurrence,
  resolvePatternUpdate,
  snapToCustomPattern,
} from "./custom-recurrence-write";
import { tr } from "../i18n/translate";
import {
  OCCURRENCE_AUTO_POSTS_SQL,
  occurrenceAutoPosts,
} from "./occurrence-auto-post";
import {
  programOfSecurity,
  seriesRoleOf,
  infersSeriesFromDate,
} from "../bonds/bond-series-resolver";
import { normalizeWebsite } from "../common/normalize-website";

/**
 * What one scheduled occurrence is, for a model reading the list.
 *
 * `unknown` is a real answer, not a gap: an unpriceable mixed-sign split posts on
 * either side of zero, so neither "bill" nor "deposit" is derivable and asserting
 * one gives the model a classification to reason from that the data cannot
 * support (issue #1247 re-audit).
 */
export type LlmScheduledKind =
  "bill" | "deposit" | "transfer" | "investment" | "unknown";

export interface LlmScheduledItem {
  id: string;
  name: string;
  accountId: string;
  accountName: string;
  payeeName: string | null;
  categoryName: string | null;
  /**
   * The cash amount this occurrence would post *today*, in `currency` -- the
   * server-resolved effective amount, not the persisted snapshot (issue #1247).
   * `null` when a component of it is unknown (a cross-currency settlement rate
   * that cannot be resolved); never a fallback to the stored `amount`, which was
   * written at whatever rate was current then.
   */
  amount: number | null;
  /** `amount !== null`. False means the current amount could not be determined. */
  amountComplete: boolean;
  /**
   * `amount` is the schedule's estimate from its payment history (issue
   * #2096), not a figure the user entered; an answer calls it an estimate.
   */
  amountEstimated: boolean;
  /**
   * Why an estimated amount is what it is, or unknown: `no-history` (no
   * payments yet), `missing-rate` (a payment's currency has no current rate),
   * `no-basis` (no payee or category); `null` when not estimated.
   */
  estimateStatus: ScheduleAmountEstimateStatus | null;
  /**
   * The currency `amount` is in. For an investment schedule this is the
   * *settlement* currency the cash lands in, not the brokerage account's.
   */
  currency: string;
  frequency: FrequencyType;
  /**
   * A `CUSTOM` schedule's rule in plain English ("every week on Mon, Wed");
   * absent for every other frequency, whose word already says it.
   */
  customSchedule?: string;
  nextDueDate: string;
  daysUntilDue: number;
  isActive: boolean;
  /** The schedule's own auto-post setting. */
  autoPost: boolean;
  /**
   * Whether the auto-post cron will post THIS occurrence (`occurrenceAutoPosts`):
   * differs from `autoPost` when the occurrence opted in or out on its own, or
   * the schedule is inactive or estimated.
   */
  occurrenceAutoPosts: boolean;
  kind: LlmScheduledKind;
  description: string | null;
}

export interface LlmUpcomingScheduledResult {
  daysWindow: number;
  itemCount: number;
  overdueCount: number;
  /**
   * `null` when any included bill's current amount is unknown, or when one of
   * them is in a currency with no rate into `totalsCurrency` -- an aggregate is
   * only a total when every component is known AND in one currency, and
   * substituting a stale persisted amount or adding two currencies as numbers
   * both report a confident wrong number (issue #1247).
   * `knownUpcomingBillsSubtotal` then carries what did convert.
   */
  totalUpcomingBills: number | null;
  totalUpcomingDeposits: number | null;
  /**
   * The currency both totals are expressed in: the user's default. Each item
   * keeps its OWN `currency`, which need not be this one -- a scheduled
   * investment settles in its settlement account's currency.
   */
  totalsCurrency: string;
  /** Present only when the matching total is `null`. Never a total's stand-in. */
  knownUpcomingBillsSubtotal?: number;
  knownUpcomingDepositsSubtotal?: number;
  /** False when ANY listed item's current amount is unknown, totals included. */
  amountsComplete: boolean;
  /** The items whose current amount is unknown, so an answer can name them. */
  unknownAmountItems?: string[];
  /**
   * The currency pairs a component could not be converted through, so a withheld
   * total says why rather than leaving a bare `null`. Empty when every component
   * converted.
   */
  missingRatePairs?: string[];
  items: LlmScheduledItem[];
}

export interface LlmScheduledFilter {
  kind?: LlmScheduledKind | "all";
  accountIds?: string[];
  isActive?: boolean;
}

export interface LlmUpcomingFilter extends LlmScheduledFilter {
  days?: number;
}

/**
 * One per-occurrence override as the list read returns it: the stored row plus
 * the server's answer for what that occurrence would post today (issue #1247).
 */
export type ScheduledTransactionOverrideReadModel =
  ScheduledTransactionOverride & {
    investmentForecastAmount: number | null;
    effectiveAmount: number | null;
    effectiveAmountComplete: boolean;
  };

/**
 * A schedule as it stood when it was deleted, for its history entry:
 * `removedSchedule` is what the undo restores, every row the delete took.
 */
export type DeletedSchedule = ScheduledTransaction & {
  readonly removedSchedule: RemovedScheduleSnapshot;
};

/**
 * A scheduled transaction as `findAll` returns it: the stored row, its
 * overrides, and the effective-amount contract every consumer reads instead of
 * the persisted `amount` (issue #1247).
 *
 * `effectiveAmount` is the cash amount this schedule's un-overridden occurrences
 * would post today, in `effectiveCurrencyCode`; `null` (with
 * `effectiveAmountComplete` false) when a component of it -- today, a
 * cross-currency settlement rate -- cannot be determined. A consumer renders
 * that as unavailable or withholds the total it belongs to; it never falls back
 * to `amount`, which is a snapshot at whatever rate was current when it was
 * written.
 */
export type ScheduledTransactionReadModel = ScheduledTransaction & {
  overrideCount?: number;
  nextOverride?: ScheduledTransactionOverrideReadModel | null;
  /**
   * The auto-post cron posts the next occurrence once it is due, by the
   * schedule's setting or that occurrence's own override
   * (`occurrenceAutoPosts`, INV-OCCURRENCE-004). Differs from `autoPost` when
   * the next occurrence opted in or out, or the schedule is inactive or
   * estimated.
   */
  nextOccurrenceAutoPosts: boolean;
  futureOverrides?: ScheduledTransactionOverrideReadModel[];
  investmentForecastExchangeRate: number | null;
  investmentForecastAmount: number | null;
  effectiveAmount: number | null;
  effectiveAmountComplete: boolean;
  effectiveCurrencyCode: string;
  /**
   * The account whose balance `effectiveAmount` moves -- the settlement account
   * for an investment schedule (its named funding account, or the brokerage's
   * linked cash account), `accountId` for everything else.
   *
   * The amount is half the answer and the account is the other half: a client
   * projecting a running balance from `accountId` charges the brokerage for cash
   * it never moves, which is how the dashboard's below-zero warning fired on a
   * purchase the funding account covers exactly (issue #1247, INV-OCCURRENCE-003).
   * `effectiveCurrencyCode` is this account's currency by construction, which is
   * what makes the addition sound.
   */
  settlementAccountId: string;
  /**
   * The payroll deduction rules on this bill with their figures as of today
   * (docs/specs/payroll-deductions.md section 5.3): what the forecast spends
   * occurrence by occurrence. Empty for a bill without a rule.
   */
  payrollDeductions: ScheduledPayrollDeduction[];
  /**
   * What the next occurrence of a bill with a payroll deduction rule pays, its
   * override and the yearly maximums applied (INV-PAYROLL-003); `null` when
   * unknown, absent for every other bill.
   */
  nextOccurrenceAmount?: number | null;
  /**
   * The history estimate of an `amountIsEstimated` schedule, one amount per
   * month over the horizon a client projects (issue #2096); `null` for every
   * other schedule. `effectiveAmount` is then the next occurrence's month, and
   * an override that states no amount carries its own month's estimate.
   */
  amountEstimate: ScheduleAmountEstimateReadModel | null;
};

/**
 * One occurrence, as a client receives it (issue #1247, INV-OCCURRENCE-003).
 *
 * `amount` is already the effective amount for THIS occurrence -- the override's
 * when one governs it, the schedule's otherwise -- so there is no base-versus-
 * override choice left for a consumer to make, and no persisted snapshot in the
 * payload to reach for. `null` (with `amountComplete` false) means the current
 * amount cannot be determined: render it unavailable and withhold any total
 * containing it.
 *
 * `originalDate` is the recurrence slot (the occurrence's identity, and what an
 * override edit addresses); `dueDate` is when it actually falls.
 */
export interface ScheduledOccurrenceReadModel {
  scheduledTransactionId: string;
  originalDate: string;
  dueDate: string;
  amount: number | null;
  amountComplete: boolean;
  /**
   * The signed amount that decides this occurrence's direction, or `null` when
   * the direction cannot be derived (an unpriceable mixed-sign split posts on
   * either side of zero). A client must not substitute the schedule's stored
   * amount for a `null` here -- that is the substitution `occurrenceKind` exists
   * to prevent.
   */
  directionAmount: number | null;
  currencyCode: string;
  overrideId: string | null;
  /** True when an override moved this occurrence off its recurrence slot. */
  moved: boolean;
  /** `amount` is the schedule's history estimate for this month (issue #2096). */
  estimated: boolean;
  /** The auto-post cron posts this occurrence once due (`occurrenceAutoPosts`). */
  autoPosts: boolean;
  accountId: string;
  transferAccountId: string | null;
  isTransfer: boolean;
}

const INVESTMENT_RELATIONS = [
  "account",
  "payee",
  "category",
  "transferAccount",
  "investmentSecurity",
  "investmentFundingAccount",
  "splits",
  "splits.category",
  "splits.transferAccount",
  "splits.tags",
  "splits.investmentSecurity",
];

/** The kind a scheduled split line is written as, from what the request names. */
function scheduledSplitKind(
  split: CreateScheduledTransactionSplitDto,
): SplitKind {
  if (split.splitKind) return split.splitKind;
  if (split.investment) return SplitKind.INVESTMENT;
  return split.transferAccountId ? SplitKind.TRANSFER : SplitKind.CATEGORY;
}

/**
 * A transfer moves money between two accounts: refused when they are one.
 * `create`, `update` (on the merged pair) and `previewAmountEstimate` call it.
 */
function assertDistinctTransferAccounts(
  accountId: string,
  transferAccountId: string,
): void {
  if (accountId === transferAccountId) {
    throw new BadRequestException(
      tr(
        "errors.scheduled.sameSourceAndDestination",
        "Source and destination accounts must be different",
      ),
    );
  }
}

/**
 * On an update, an omitted key means "leave the stored value"; an explicit null
 * means "clear it". `??` collapses the two, which let a `{ field: null }` PATCH
 * pass validation against the stored value and then persist the null anyway
 * (issue #1154 review). Use this so validation sees the value that will be
 * written.
 */
function suppliedOrStored<T>(supplied: T | undefined, stored: T): T {
  return supplied === undefined ? stored : supplied;
}

function sameNullableNumber(
  left: number | null | undefined,
  right: number | null | undefined,
): boolean {
  if (left == null || right == null) return left == null && right == null;
  return Number(left) === Number(right);
}

/**
 * The fields that decide what a post/edit will actually write -- the kind, the
 * accounts money moves between, the amount and currency, and every investment
 * scalar. `post()` and `update()` prepare their writes from a row read before
 * the row lock; if any of these changed by the time the lock is held, the
 * prepared write no longer describes the row and must be refused rather than
 * committing a stale operation (issue #1154 review). Presentation-only content
 * (name/payee, description, memo, tags) is deliberately excluded: it does not
 * change where money moves or how much, so a concurrent cosmetic edit does not
 * force a needless retry. The accepted trade-off is that a post racing such an
 * edit carries the pre-lock text -- the posted transaction may show the older
 * name/description while the schedule already shows the newer one. That is a
 * content-consistency gap, not a financial one, and is chosen over rejecting a
 * post because someone renamed the payee at the same instant.
 */
function sameScheduleMutationBasis(
  a: ScheduledTransaction,
  b: ScheduledTransaction,
): boolean {
  return (
    a.isInvestment === b.isInvestment &&
    a.isTransfer === b.isTransfer &&
    a.isSplit === b.isSplit &&
    // An estimated schedule posts the estimate prepared before the lock, from
    // its payee's history: a concurrent switch to or from estimating, or to
    // another payee, changes what the post means.
    (a.amountIsEstimated ?? false) === (b.amountIsEstimated ?? false) &&
    (!a.amountIsEstimated || a.payeeId === b.payeeId) &&
    a.accountId === b.accountId &&
    a.transferAccountId === b.transferAccountId &&
    a.categoryId === b.categoryId &&
    a.currencyCode === b.currencyCode &&
    sameNullableNumber(
      a.amount as unknown as number,
      b.amount as unknown as number,
    ) &&
    // The foreign-currency tuple is mutable independently of `amount`
    // (`update()` merges it partially, and normalizeFxEntry does not touch the
    // account-currency amount), so a concurrent originalAmount edit would post a
    // stale converted total otherwise (issue #1154 re-review).
    sameNullableNumber(a.originalAmount, b.originalAmount) &&
    a.originalCurrencyCode === b.originalCurrencyCode &&
    sameNullableNumber(a.exchangeRate, b.exchangeRate) &&
    a.investmentAction === b.investmentAction &&
    a.investmentSecurityId === b.investmentSecurityId &&
    a.investmentFundingAccountId === b.investmentFundingAccountId &&
    sameNullableNumber(a.investmentQuantity, b.investmentQuantity) &&
    sameNullableNumber(a.investmentPrice, b.investmentPrice) &&
    sameNullableNumber(a.investmentCommission, b.investmentCommission) &&
    sameNullableNumber(a.investmentTotalAmount, b.investmentTotalAmount) &&
    sameNullableNumber(a.investmentExchangeRate, b.investmentExchangeRate)
  );
}

/**
 * The money-shaping fields of one scheduled split. A split is not presentation
 * metadata: a transfer split creates a counterpart transaction and moves the
 * target account, and an investment split creates an embedded investment. So a
 * post that builds its lines from the base scheduled splits must verify the set
 * did not change under the parent lock (issue #1154 re-review).
 */
function scheduledSplitBasis(split: ScheduledTransactionSplit): string {
  return JSON.stringify({
    id: split.id,
    kind: split.kind,
    categoryId: split.categoryId ?? null,
    transferAccountId: split.transferAccountId ?? null,
    amount: Number(split.amount),
    memo: split.memo ?? null,
    investmentAction: split.investmentAction ?? null,
    investmentSecurityId: split.investmentSecurityId ?? null,
    investmentBrokerageAccountId: split.investmentBrokerageAccountId ?? null,
    investmentQuantity:
      split.investmentQuantity == null
        ? null
        : Number(split.investmentQuantity),
    investmentPrice:
      split.investmentPrice == null ? null : Number(split.investmentPrice),
    investmentCommission:
      split.investmentCommission == null
        ? null
        : Number(split.investmentCommission),
    investmentExchangeRate:
      split.investmentExchangeRate == null
        ? null
        : Number(split.investmentExchangeRate),
    tagIds: (split.tags ?? []).map((t) => t.id).sort(),
  });
}

/**
 * Days an auto-post of a bond-linked purchase may wait for its month's series
 * before the failure alert fires (the series is fetched by a person or by the
 * auto-fetch, so the 00:05 run on the 1st routinely precedes it).
 */
const BOND_SERIES_WAIT_DAYS = 3;

/** The refusal of a bond purchase whose series cannot be inferred yet. */
function isSeriesNotDetermined(error: unknown): boolean {
  if (!(error instanceof BadRequestException)) return false;
  const body = error.getResponse();
  return (
    typeof body === "object" &&
    body !== null &&
    (body as { errorCode?: unknown }).errorCode === "SERIES_NOT_DETERMINED"
  );
}

function sameScheduledSplitBasis(
  before: ScheduledTransactionSplit[],
  current: ScheduledTransactionSplit[],
): boolean {
  if (before.length !== current.length) return false;
  const norm = (rows: ScheduledTransactionSplit[]) =>
    rows.map(scheduledSplitBasis).sort();
  const a = norm(before);
  const b = norm(current);
  return a.every((row, i) => row === b[i]);
}

/**
 * Whether two occurrence-override snapshots describe the same effective posting
 * state. Compared alongside `updatedAt` so a same-millisecond timestamp
 * collision is harmless when the values actually differ (issue #1154 re-review).
 */
function sameOverrideMutationBasis(
  before: ScheduledTransactionOverride | null,
  current: ScheduledTransactionOverride | null,
): boolean {
  // null and undefined both mean "no override"; treat them as equal so an
  // override-less post is not falsely flagged as changed.
  if (!before || !current) return !before && !current;
  return (
    before.id === current.id &&
    String(before.overrideDate) === String(current.overrideDate) &&
    sameNullableNumber(before.amount, current.amount) &&
    (before.categoryId ?? null) === (current.categoryId ?? null) &&
    (before.description ?? null) === (current.description ?? null) &&
    (before.isSplit ?? null) === (current.isSplit ?? null) &&
    sameNullableNumber(before.investmentQuantity, current.investmentQuantity) &&
    sameNullableNumber(before.investmentPrice, current.investmentPrice) &&
    sameNullableNumber(
      before.investmentTotalAmount,
      current.investmentTotalAmount,
    ) &&
    JSON.stringify(before.splits ?? null) ===
      JSON.stringify(current.splits ?? null)
  );
}

/**
 * A hook run inside a posting transaction. Named, so a function taking it is not
 * mistaken for one that holds a transaction (`transaction-fan-out.guard.spec.ts`
 * reads a parameter typed `EntityManager` that way).
 */
export type PostBeforeWrite = (manager: EntityManager) => Promise<void>;

/**
 * What a posting inside a caller's transaction leaves for after that
 * transaction's commit (INV-CACHE-001): the accounts, securities and settled
 * schedules it touched, and the steps `post` otherwise runs itself once its own
 * transaction has committed. Keyed, so a schedule posted twice re-prices its
 * next installment once.
 */
export interface PostAfterCommit {
  accountIds: Set<string>;
  securityIds: Set<string>;
  settledScheduleIds: Set<string>;
  steps: Map<string, () => Promise<unknown>>;
}

/**
 * A bank row the posting takes the place of
 * (`docs/specs/import-scheduled-match.md` section 5). Set by the file import
 * only, which posts inside its own transaction.
 */
export interface PostForBankRow {
  /** Every line's amount as reviewed, by `occurrenceLineId`; null when not split. */
  lineAmounts: ReadonlyMap<string, number> | null;
  /** A transfer's authorization, decided before the transaction (`prepareBankRowTransfer`). */
  preparedTransfer: PreparedTransfer | null;
  /** Runs with the row written in the bank's account, in the same transaction. */
  onWritten: (manager: EntityManager, transactionId: string) => Promise<void>;
  afterCommit: PostAfterCommit;
}

/**
 * How a review names one line of an occurrence: the split's own id, else (an
 * override line stored before lines had one) its place in the override.
 */
export function occurrenceLineId(
  line: { id?: string | null },
  index: number,
): string {
  return line.id || `line-${index}`;
}

/** A hook run inside a posting transaction with the investment transaction the post created. */
export type PostAfterInvestmentWrite = (
  manager: EntityManager,
  investmentTransactionId: string,
) => Promise<void>;

/** Who is updating a schedule, from the verified identity only. */
export interface ScheduleUpdateOptions {
  /**
   * The editor is a delegate acting for the owner: an estimated schedule's
   * payee and category, which decide whose history it reads, are the owner's
   * to change (issue #2096).
   */
  actorIsDelegate?: boolean;
}

/** A schedule before and after an update, as its history entry records it. */
export interface UpdatedSchedule {
  before: ScheduledTransaction;
  after: ScheduledTransaction;
}

/**
 * Insert `row` under an id the caller chose. `save` would read the id first and
 * turn a repeat into an update; an insert leaves it to the primary key, whose
 * refusal the HTTP layer answers as a 409.
 */
async function insertUnderId(
  repo: Repository<ScheduledTransaction>,
  row: ScheduledTransaction,
  id: string,
): Promise<{ id: string }> {
  await repo.insert({ ...row, id } as Parameters<typeof repo.insert>[0]);
  return { id };
}

/** How far from a trade's day a scheduled investment may be due and still be the one the trade paid, at most. */
export const TRADE_SCHEDULE_WINDOW_DAYS = 7;

/**
 * The window for one schedule: under half its cycle, so the occurrence AFTER
 * the one a trade paid is never inside it (a weekly buy posted on the 5th is
 * next due on the 12th, which a 7-day window around a trade on the 5th would
 * take for the one that trade paid). A daily schedule matches its own day only;
 * a one-time one has no next occurrence and keeps the full window.
 */
export function tradeScheduleWindowDays(
  frequency: FrequencyType,
  customRecurrence?: CustomRecurrence | null,
): number {
  // A Custom rule has no fixed cycle; its shortest gap is what the next
  // occurrence can be as close as, so a Monday-and-Tuesday schedule matches
  // its own day only (docs/specs/custom-recurrence.md section 4). Without a
  // rule nothing is known about the spacing: the narrowest window.
  if (frequency === "CUSTOM") {
    const gap = customMinGapDays(customRecurrence);
    if (!gap) return 0;
    return Math.max(
      0,
      Math.min(TRADE_SCHEDULE_WINDOW_DAYS, Math.floor((gap - 1) / 2)),
    );
  }
  const cycle = FREQUENCY_CYCLE_DAYS[frequency];
  if (!cycle) return TRADE_SCHEDULE_WINDOW_DAYS;
  return Math.max(
    0,
    Math.min(TRADE_SCHEDULE_WINDOW_DAYS, Math.floor((cycle - 1) / 2)),
  );
}

/**
 * Every split line's category is the person's and fits the line: a category
 * line takes only Income or Expense, a transfer line any type, which its
 * posting writes to the row it links (INV-CATEGORY-001). An investment line
 * holds none. A refusal writes nothing.
 */
async function fitScheduledSplitCategories(
  m: EntityManager,
  userId: string,
  splits: readonly CreateScheduledTransactionSplitDto[],
): Promise<void> {
  await fitCategories(
    m,
    userId,
    splits
      .filter((split) => scheduledSplitKind(split) !== SplitKind.INVESTMENT)
      .map((split) => ({
        categoryId: split.categoryId,
        holder:
          scheduledSplitKind(split) === SplitKind.TRANSFER
            ? ("transfer" as const)
            : ("category" as const),
      })),
  );
}

@Injectable()
export class ScheduledTransactionsService {
  private readonly logger = new Logger(ScheduledTransactionsService.name);

  constructor(
    @Inject(forwardRef(() => AccountsService))
    private accountsService: AccountsService,
    // forwardRef on the next four: each of these classes sits on a require
    // cycle back to this file, so its reflected parameter type is `undefined`
    // under some load orders and Nest reports "can't resolve dependencies of
    // the ScheduledTransactionsService (..., ?, ...)" at boot. The occurrence
    // pair joined that cycle with issue #1247, through
    // ScheduledEffectiveAmountService -> InvestmentTransactionsService ->
    // AccountsService. See `src/module-graph.spec.ts`.
    @Inject(forwardRef(() => TransactionsService))
    private transactionsService: TransactionsService,
    @Inject(forwardRef(() => InvestmentTransactionsService))
    private investmentTransactionsService: InvestmentTransactionsService,
    // The single server-side answer to "what would this occurrence post today"
    // (issue #1247). Every FX/provenance decision the schedule makes -- the
    // projection, the posting and the read models AI, MCP, the dashboard, the
    // budget and the reports consume -- comes from here, so no surface can grow
    // its own copy of the #1167 rules.
    @Inject(forwardRef(() => ScheduledEffectiveAmountService))
    private effectiveAmounts: ScheduledEffectiveAmountService,
    // The single server-side answer to "which occurrence is due, and when"
    // (issue #1247). Centralizing the arithmetic was half the fix: every surface
    // still chose its own member of the resolver's result, so this owns the
    // recurrence expansion and the override selection as well.
    @Inject(forwardRef(() => ScheduledOccurrenceService))
    private occurrences: ScheduledOccurrenceService,
    private overrideService: ScheduledTransactionOverrideService,
    private loanService: ScheduledTransactionLoanService,
    private dataSource: DataSource,
    private actionHistoryService: ActionHistoryService,
    @Inject(forwardRef(() => ExchangeRateService))
    private exchangeRateService: ExchangeRateService,
    // forwardRef: SystemAlertsModule reaches NotificationsModule, which
    // imports this module back -- the edge sits on a require cycle.
    @Inject(forwardRef(() => SystemAlertService))
    private systemAlerts: SystemAlertService,
    // The history estimate of an estimated schedule (issue #2096): the list
    // read model, the save-time snapshot, the form's preview and the posting
    // default all read it from here.
    private amountEstimates: ScheduledAmountEstimateService,
  ) {}

  @Cron("5 * * * *")
  async processAutoPostTransactions(): Promise<void> {
    this.logger.log("Starting auto-post processing for scheduled transactions");
    // RLS (task C2): the timezone/candidate fan-out queries span users, so the
    // body runs under a system context; each per-user post() re-enters a user
    // context below so it keeps the owner's RLS net.
    return withSystemContext(() => this.processAutoPostWithinContext());
  }

  private async processAutoPostWithinContext(): Promise<void> {
    try {
      const userIdsByTz = await getUsersByEffectiveTimezone(this.dataSource);
      if (userIdsByTz.size === 0) return;

      let totalSuccess = 0;
      let totalError = 0;
      let totalSkipped = 0;
      let totalDeferred = 0;

      for (const [tz, userIds] of userIdsByTz) {
        const today = todayInTimezone(tz);
        if (!today) {
          this.logger.warn(
            `Skipping ${userIds.length} user(s) with invalid timezone "${tz}"`,
          );
          continue;
        }

        // One read block per timezone bucket. It must COMMIT before the
        // per-user posting loop below: each post() runs its own user-context
        // transactions, which would otherwise join this system-context one.
        const dueTransactions = await withScopedDb(
          this.dataSource,
          async (m) => {
            const candidates = await m
              .getRepository(ScheduledTransaction)
              .find({
                where: {
                  userId: In(userIds),
                  isActive: true,
                  autoPost: true,
                  // An estimated schedule is never auto-posted (issue #2096):
                  // the estimate is a forecast, and a person confirms it.
                  amountIsEstimated: false,
                  nextDueDate: LessThanOrEqual(today) as any,
                },
                relations: INVESTMENT_RELATIONS,
                order: { nextDueDate: "ASC" },
              });

            const postponedIds = await this.findPostponedIds(
              candidates.map((t) => t.id),
              today,
            );
            // An auto-posting schedule whose current occurrence was set to
            // be posted by a person (its override's auto_post = false) waits.
            const optedOutIds = await this.findAutoPostOptOutIds(
              candidates.map((t) => t.id),
            );
            const dueByDate = candidates.filter(
              (t) => !postponedIds.has(t.id) && !optedOutIds.has(t.id),
            );

            // Every schedule whose current occurrence has an override that
            // makes it due today and auto-posting by the occurrence's own rule
            // (occurrenceAutoPosts): a date moved earlier, or one occurrence
            // of a manual or estimated schedule opted in.
            const overrideDueIds = await m
              .getRepository(ScheduledTransactionOverride)
              .createQueryBuilder("o")
              .innerJoin("o.scheduledTransaction", "st")
              .where("st.userId IN (:...userIds)", { userIds })
              .andWhere("o.overrideDate <= :today", { today })
              .andWhere("o.originalDate = st.nextDueDate")
              .andWhere(OCCURRENCE_AUTO_POSTS_SQL)
              .select("st.id", "id")
              .distinct(true)
              .getRawMany();

            const dueByDateIds = new Set(dueByDate.map((t) => t.id));
            const overrideOnlyIds = overrideDueIds
              .map((r) => r.id as string)
              .filter((id) => !dueByDateIds.has(id));

            let overrideDueTransactions: ScheduledTransaction[] = [];
            if (overrideOnlyIds.length > 0) {
              overrideDueTransactions = await m
                .getRepository(ScheduledTransaction)
                .find({
                  where: overrideOnlyIds.map((id) => ({ id })),
                  relations: INVESTMENT_RELATIONS,
                });
            }

            return [...dueByDate, ...overrideDueTransactions];
          },
        );
        if (dueTransactions.length === 0) continue;

        for (const scheduled of dueTransactions) {
          try {
            await withUserContext(
              scheduled.userId,
              () =>
                // Auto-post: refuse under the lock if the user turned the schedule
                // inactive or off auto-post after cron selected it (issue #1154
                // re-review). The ConflictException is treated as "claimed
                // elsewhere" and skipped below. `expectedDueDate` pins the post
                // to the occurrence selected here, so a replica that loses the
                // race skips rather than posting the next one (issue #1452).
                this.post(scheduled.userId, scheduled.id, undefined, {
                  requireActiveAutoPost: true,
                  expectedDueDate: ensureYMD(scheduled.nextDueDate),
                }),
              // The bucket's zone, so "today" is the user's, not the server's.
              tz,
            );
            totalSuccess++;
          } catch (error) {
            if (error instanceof ConflictException) {
              // Another replica -- or a manual post -- claimed this occurrence
              // first. Every backend replica fires this cron, so losing the
              // claim is the normal outcome for all but one of them, not a
              // failure: the money was posted exactly once, by the winner.
              totalSkipped++;
              continue;
            }
            if (
              error instanceof NotFoundException &&
              !(await this.scheduleStillExists(scheduled.userId, scheduled.id))
            ) {
              // The cron selected this row moments ago and it is gone: the
              // winning replica posted a ONCE schedule and deleted it inside
              // the same posting transaction (post(): `m.delete(
              // ScheduledTransaction, id)` in the locked claim block), or the
              // user deleted it in between. Neither is "could not be posted".
              //
              // Only when the SCHEDULE is gone. post() also reaches services
              // that throw NotFoundException for a missing account, security
              // or transfer target, and that schedule is genuinely broken: it
              // fails every hour until someone fixes it, so it falls through to
              // the alert below. A NotFoundException alone cannot tell the two
              // apart; the row's existence can.
              this.logger.debug(
                `Auto-post skipped scheduled transaction ${scheduled.id}: ` +
                  "no longer exists (posted and removed elsewhere, or deleted)",
              );
              totalSkipped++;
              continue;
            }
            // A bond-linked BUY/REINVEST due on the 1st posts at ~00:05, before
            // the new month's series exists (the series is fetched by a person
            // or by the 07:15 auto-fetch). That refusal is "wait", not
            // "failed": nothing was written (the claim, the lock and the
            // investment write share one transaction in post(), so the
            // refusal rolled all of it back), `next_due_date` did not advance,
            // and the next hourly run selects the occurrence again. No alert
            // until it is BOND_SERIES_WAIT_DAYS past due. Double-posting stays
            // impossible: the schedule row's pessimistic_write lock plus the
            // `scheduled_transaction_postings` claim key (one row per
            // occurrence) are taken in post() on every attempt, so a retry on
            // any replica either posts exactly once or writes nothing.
            const seriesWait = isSeriesNotDetermined(error);
            const dueYmd = ensureYMD(scheduled.nextDueDate);
            const daysOverdue = daysBetweenYMD(dueYmd, today);
            if (seriesWait && daysOverdue < BOND_SERIES_WAIT_DAYS) {
              totalDeferred++;
              this.logger.log(
                `Auto-post of "${scheduled.name}" (ID: ${scheduled.id}) waits ` +
                  `for its bond series (due ${dueYmd}, ${daysOverdue} day(s) ` +
                  "overdue); retried by the next run",
              );
              continue;
            }
            totalError++;
            this.logger.error(
              `Failed to auto-post "${scheduled.name}" (ID: ${scheduled.id}): ${error.message}`,
              error.stack,
            );
            const seriesMonth = dueYmd.slice(0, 7);
            const failureText = seriesWait
              ? `the bond series for ${seriesMonth} is missing, so the series ` +
                `of this purchase cannot be determined (${daysOverdue} days ` +
                "overdue). Fetch the series first (Refresh on the security " +
                "page, or switch on auto-fetch)"
              : String(error.message);
            // Tell the affected user in-app -- this is their money not moving,
            // actionable by them (post it manually from Bills), so it is a
            // per-user alert and not an admin one. `raiseUserAlert` never
            // throws and seeds its own user context, so the loop's isolation
            // holds.
            await this.systemAlerts.raiseUserAlert(scheduled.userId, {
              type: NotificationType.SCHEDULED_POST_FAILED,
              severity: NotificationSeverity.WARNING,
              title: `${scheduled.name} could not be posted`,
              message:
                `Your scheduled transaction "${scheduled.name}" due ` +
                `${scheduled.nextDueDate} failed to post automatically: ` +
                `${failureText.slice(0, 300)}. You can post it ` +
                "manually from Bills.",
              // Where the bell -- and now the push / email fan-out -- sends the
              // reader: the Bills page the copy tells them to post from. Without
              // it the deep-link (Phase 3) falls back to the app root.
              target: "/bills",
              data: {
                system: true,
                scheduledId: scheduled.id,
                scheduledName: scheduled.name,
                dueDate: scheduled.nextDueDate,
                error: failureText.slice(0, 300),
              },
              // A waiting series alert is once per occurrence (the key has no
              // run date), not once per day like any other failure.
              dedupeKey: seriesWait
                ? `SCHEDULED_POST_FAILED:${scheduled.id}:${dueYmd}:series`
                : `SCHEDULED_POST_FAILED:${scheduled.id}:` +
                  new Date().toISOString().slice(0, 10),
            });
          }
        }
      }

      this.logger.log(
        `Auto-post processing complete: ${totalSuccess} succeeded, ` +
          `${totalSkipped} already claimed elsewhere, ${totalError} failed` +
          (totalDeferred > 0
            ? `, ${totalDeferred} waiting for a bond series`
            : ""),
      );
    } catch (error) {
      this.logger.error("Auto-post processing failed", error.stack);
    }
  }

  /**
   * Re-derive the account-currency estimate held in `amount` for every
   * foreign-currency schedule, from the latest stored rate.
   *
   * A scheduled transaction is by definition future-dated, so there is no rate
   * for its due date yet -- the best available answer is today's. Everything
   * that reads `amount` (the bills list, the cash-flow forecast chart, budgets,
   * the upcoming-bills widgets) therefore shows a figure that tracks the market
   * instead of the rate that happened to apply the day the schedule was
   * created. The rate actually used is looked up again for the posting date
   * when the occurrence posts, so this estimate never decides what is booked.
   *
   * Runs 20 minutes past the exchange-rate refresh (5:05 PM New York,
   * Monday-Friday) so it reads rates the same run just stored; on a day the
   * markets are shut it simply does not fire.
   */
  @Cron("25 17 * * 1-5", { timeZone: "America/New_York" })
  async refreshForeignCurrencyEstimates(): Promise<void> {
    // RLS: the sweep spans every user, so the discovery read runs under a
    // system context and each per-user write re-enters that user's context.
    await withSystemContext(() =>
      this.refreshForeignCurrencyEstimatesWithinContext(),
    );
  }

  private async refreshForeignCurrencyEstimatesWithinContext(): Promise<void> {
    try {
      const rows = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(ScheduledTransaction).find({
          where: { isActive: true },
          select: {
            id: true,
            userId: true,
            name: true,
            originalAmount: true,
            originalCurrencyCode: true,
            currencyCode: true,
          },
        }),
      );
      const foreign = rows.filter(
        (r) => r.originalCurrencyCode && r.originalAmount !== null,
      );
      if (foreign.length === 0) return;

      // The money precision of each account currency the estimates are in,
      // read once for the sweep: a coin-denominated schedule is converted at
      // its coin's places, a fiat one at four.
      const places = await withScopedDb(this.dataSource, (m) =>
        loadCurrencyPlacesForRead(
          m,
          foreign.map((r) => r.currencyCode),
        ),
      );

      // One lookup per currency pair, not per schedule -- a user with a dozen
      // USD subscriptions on the same card needs exactly one.
      const rateCache = new Map<string, number | null>();
      let updated = 0;

      for (const row of foreign) {
        const pair = `${row.originalCurrencyCode}->${row.currencyCode}`;
        if (!rateCache.has(pair)) {
          rateCache.set(
            pair,
            // Rounded before it multiplies, so the stored amount is the
            // stored rate's product, as the schedule form saves it.
            await resolveFxRateOrNull(
              this.exchangeRateService,
              row.originalCurrencyCode as string,
              row.currencyCode,
              null,
            ),
          );
        }
        const rate = rateCache.get(pair);
        if (rate === null || rate === undefined) continue;

        try {
          // Discovery and rate lookup only identify candidates. Read the
          // amount and fee again under the schedule lock, and use the cached
          // quote only if it still describes the same currency pair.
          const changed = await withUserContext(row.userId, () =>
            withScopedDb(this.dataSource, async (m) => {
              const current = await m
                .getRepository(ScheduledTransaction)
                .findOne({
                  where: { id: row.id, userId: row.userId },
                  lock: { mode: "pessimistic_write" },
                });
              if (
                !current ||
                !current.isActive ||
                current.originalAmount === null ||
                current.originalCurrencyCode !== row.originalCurrencyCode ||
                current.currencyCode !== row.currencyCode
              )
                return false;
              // Read the fee for the locked schedule's current account.
              const account = await m.getRepository(Account).findOne({
                where: { id: current.accountId },
                select: { fxFeePercent: true },
              });
              if (!account) return false;
              const decimals = moneyDecimalsForCode(
                places,
                current.currencyCode,
              );
              const converted = applyFxConversion(
                Number(current.originalAmount),
                rate,
                account.fxFeePercent ?? null,
                { toDecimals: decimals },
              );
              if (
                converted.amount ===
                  roundMoney(Number(current.amount), decimals) &&
                rate === roundFxRate(Number(current.exchangeRate))
              )
                return false;
              await m.update(ScheduledTransaction, current.id, {
                amount: converted.amount,
                exchangeRate: rate,
              });
              return true;
            }),
          );
          if (changed) updated++;
        } catch (error) {
          this.logger.error(
            `Failed to refresh the ${pair} estimate for "${row.name}" (ID: ${row.id}): ${error.message}`,
          );
        }
      }

      this.logger.log(
        `Foreign-currency schedule estimates refreshed: ${updated} of ${foreign.length} updated`,
      );
    } catch (error) {
      this.logger.error(
        "Foreign-currency schedule estimate refresh failed",
        error.stack,
      );
    }
  }

  private async findPostponedIds(
    candidateIds: string[],
    today: string,
  ): Promise<Set<string>> {
    if (candidateIds.length === 0) {
      return new Set();
    }

    const rows = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(ScheduledTransactionOverride)
        .createQueryBuilder("o")
        .innerJoin("o.scheduledTransaction", "st")
        .where("o.scheduledTransactionId IN (:...ids)", { ids: candidateIds })
        .andWhere("o.originalDate = st.nextDueDate")
        .andWhere("o.overrideDate > :today", { today })
        .select("o.scheduledTransactionId", "id")
        .distinct(true)
        .getRawMany(),
    );

    return new Set(rows.map((r) => r.id as string));
  }

  /**
   * The schedules among `candidateIds` whose current occurrence's override
   * turns auto-posting off for that one occurrence (`auto_post = false`).
   */
  private async findAutoPostOptOutIds(
    candidateIds: string[],
  ): Promise<Set<string>> {
    if (candidateIds.length === 0) {
      return new Set();
    }

    const rows = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(ScheduledTransactionOverride)
        .createQueryBuilder("o")
        .innerJoin("o.scheduledTransaction", "st")
        .where("o.scheduledTransactionId IN (:...ids)", { ids: candidateIds })
        .andWhere("o.originalDate = st.nextDueDate")
        .andWhere("o.autoPost = :off", { off: false })
        .select("o.scheduledTransactionId", "id")
        .distinct(true)
        .getRawMany(),
    );

    return new Set(rows.map((r) => r.id as string));
  }

  async create(
    userId: string,
    createDto: CreateScheduledTransactionDto,
    options: { actorIsDelegate?: boolean } = {},
  ): Promise<ScheduledTransaction> {
    const result = await this.createWithoutHistory(userId, createDto, options);
    this.recordCreated(userId, result);
    return result;
  }

  /**
   * Record the "create" history entry of a schedule. A caller that creates one
   * inside its own transaction uses `createWithoutHistory` and calls this after
   * that transaction commits: an un-awaited record issued inside it would join
   * the ambient transaction and race its callback.
   */
  recordCreated(userId: string, result: ScheduledTransaction): void {
    this.actionHistoryService.record(userId, {
      entityType: "scheduled_transaction",
      entityId: result.id,
      action: "create",
      afterData: { ...result },
      description: `Created scheduled transaction "${result.name}"`,
      descriptionKey: "createdScheduledTransaction",
      descriptionParams: { name: result.name },
    });
  }

  async createWithoutHistory(
    userId: string,
    createDto: CreateScheduledTransactionDto,
    /**
     * An acting delegate writes the schedule: recorded on the row, so its
     * automatic posting skips the owner's structural rules (INV-RULE-001).
     * From the verified identity only.
     */
    options: {
      actorIsDelegate?: boolean;
      /**
       * The id the row is inserted under, for a caller whose request may be
       * sent twice (docs/specs/bills-what-if.md section 8). Inserted, never
       * saved: an id already in the table is the primary key's refusal, not an
       * update of the row that holds it.
       */
      id?: string;
    } = {},
  ): Promise<ScheduledTransaction> {
    if (createDto.isInvestment && createDto.isTransfer) {
      throw new BadRequestException(
        tr(
          "errors.scheduled.notTransferAndInvestment",
          "A scheduled transaction cannot be both a transfer and an investment",
        ),
      );
    }

    const account = await this.accountsService.findOne(
      userId,
      createDto.accountId,
    );

    if (createDto.isTransfer && createDto.transferAccountId) {
      await this.accountsService.findOne(userId, createDto.transferAccountId);
      assertDistinctTransferAccounts(
        createDto.accountId,
        createDto.transferAccountId,
      );
    }

    if (createDto.isInvestment) {
      if (account.accountSubType !== AccountSubType.INVESTMENT_BROKERAGE) {
        throw new BadRequestException(
          tr(
            "errors.scheduled.requiresBrokerageAccount",
            "Scheduled investment transactions require a brokerage account",
          ),
        );
      }
      this.validateInvestmentFields(createDto);
      await this.assertBondSeriesNameable(userId, createDto);
      // Only validate a funding account the action will actually use; a value
      // supplied for a non-BUY/SELL action is dropped at persist time, so
      // rejecting it here would refuse a request the write would have cleaned.
      if (
        createDto.investmentAction &&
        FUNDING_ACCOUNT_ACTIONS.has(createDto.investmentAction) &&
        createDto.investmentFundingAccountId
      ) {
        await this.accountsService.findOne(
          userId,
          createDto.investmentFundingAccountId,
        );
      }
    }

    const {
      splits,
      isTransfer,
      transferAccountId,
      isInvestment,
      // Written by `writeScheduledInvestmentCharges` and resolved below, never
      // spread onto the row.
      investmentCharges: _investmentCharges,
      investmentIncomeCategoryId: _investmentIncomeCategoryId,
      ...transactionData
    } = createDto;
    const hasSplits = !isInvestment && splits && splits.length > 0;

    // A Custom schedule stores its rule in canonical form and starts on the
    // pattern; any other frequency stores none (docs/specs/custom-recurrence.md
    // section 5). Decided before the estimate below reads the due date.
    const customRecurrence = resolveCustomRecurrence(
      createDto.frequency,
      createDto.customRecurrence,
    );
    const startDate = transactionData.startDate || transactionData.nextDueDate;
    const nextDueDate = customRecurrence
      ? snapToCustomPattern(
          transactionData.nextDueDate,
          startDate,
          customRecurrence,
        )
      : transactionData.nextDueDate;

    // The schedule's own currency is its account's; a foreign entry is the
    // `originalCurrencyCode` trio below. Refused before any write, as a
    // posting would refuse it at every due date (A26-S15-10).
    assertTransactionCurrencyMatchesAccount(
      createDto.currencyCode,
      account.currencyCode,
    );

    const fx = this.resolveScheduleFx(createDto, account.currencyCode, {
      isSplit: !!(hasSplits && !isTransfer),
      isTransfer: !!isTransfer,
      isInvestment: !!isInvestment,
    });

    // An estimated schedule (issue #2096) is refused in any shape the estimate
    // cannot price, before anything is written; its stored amount is the next
    // occurrence's estimate when there is one.
    if (createDto.amountIsEstimated) {
      this.assertEstimatable({
        isSplit: !!(hasSplits && !isTransfer),
        isTransfer: !!isTransfer,
        isInvestment: !!isInvestment,
        autoPost: !!createDto.autoPost,
        payeeId: createDto.payeeId ?? null,
        categoryId: createDto.categoryId ?? null,
        transferAccountId: isTransfer ? (transferAccountId ?? null) : null,
      });
    }
    const snapshot = createDto.amountIsEstimated
      ? await this.estimatedSnapshot(
          userId,
          estimateBasisOf({
            payeeId: createDto.payeeId ?? null,
            categoryId: createDto.categoryId ?? null,
            currencyCode: account.currencyCode,
            accountId: createDto.accountId,
            isTransfer: !!isTransfer,
            transferAccountId: transferAccountId ?? null,
            frequency: createDto.frequency,
            nextDueDate,
            originalCurrencyCode: fx.originalCurrencyCode,
          }),
          nextDueDate,
        )
      : null;
    const scheduleAmount = snapshot?.amount ?? createDto.amount;
    // A foreign-currency bill's snapshot is its biller-currency estimate too
    // (issue #2458), at the rate it was converted at; unknown, the entry sent.
    const scheduleFx =
      snapshot && snapshot.originalAmount !== null && fx.originalCurrencyCode
        ? {
            ...fx,
            originalAmount: snapshot.originalAmount,
            exchangeRate: snapshot.exchangeRate ?? fx.exchangeRate,
          }
        : fx;

    // Record the currency pair a stored investment rate belongs to (issue
    // #1167). Only resolved when a rate is actually supplied, so a rateless
    // investment schedule adds no reads and no new failure modes.
    const investmentRateProvenance = isInvestment
      ? await this.effectiveAmounts.resolveInvestmentRateProvenance(
          userId,
          transactionData.investmentExchangeRate,
          {
            accountId: transactionData.accountId,
            fundingAccountId: FUNDING_ACCOUNT_ACTIONS.has(
              transactionData.investmentAction as InvestmentAction,
            )
              ? transactionData.investmentFundingAccountId
              : null,
            securityId: transactionData.investmentSecurityId,
          },
        )
      : { from: null, to: null };

    const saved = await withScopedDb(this.dataSource, async (m) => {
      // Categories are fitted below under the shared category-owner lock,
      // taken first, before any row lock (`common/db/locks.ts`).
      if (
        transactionData.categoryId ||
        (hasSplits && splits.some((split) => split.categoryId)) ||
        (hasSplits && splitsNameInvestmentCategory(splits)) ||
        (isInvestment && namesInvestmentCategory(createDto))
      ) {
        await lockCategoryOwnerShared(m, userId);
      }
      const moneyDecimals = await this.assertScheduleAmountsPrecision(
        m,
        account.currencyCode,
        {
          amount: scheduleAmount,
          originalAmount: scheduleFx.originalAmount,
          originalCurrencyCode: scheduleFx.originalCurrencyCode,
          splits: hasSplits && !isTransfer ? splits : undefined,
        },
      );
      // The lines sum to the parent at the account currency's precision,
      // judged with the same currency read as the places above.
      if (hasSplits && !isTransfer) {
        this.validateSplits(splits, createDto.amount, moneyDecimals);
      }
      if (customRecurrence) {
        await assertCustomFrequencyAllowed(m, userId, {
          id: null,
          splitTransferAccountIds:
            hasSplits && !isTransfer
              ? splits.map((split) => split.transferAccountId)
              : [],
        });
      }
      // The schedule's category is the person's and fits what the schedule
      // posts (INV-CATEGORY-001): a scheduled transfer takes any type, a
      // scheduled ordinary transaction only Income or Expense. Its split lines
      // fit theirs, before the schedule is saved.
      if (hasSplits) await fitScheduledSplitCategories(m, userId, splits);
      if (!(hasSplits || isInvestment)) {
        await fitCategory(
          m,
          userId,
          transactionData.categoryId,
          isTransfer ? "transfer" : "category",
        );
      }
      // The trade's template lines, the commission they come to and its income
      // category, or the refusal a manual entry of the same request would get
      // (docs/specs/investment-charges.md 2.4 and 7.2).
      const investmentCharges: ScheduledChargeResolution | null =
        isInvestment && transactionData.investmentAction
          ? await resolveScheduledInvestmentCharges(m, userId, {
              action: transactionData.investmentAction as InvestmentAction,
              scheduledTransactionId: null,
              storedCommission: 0,
              storedIncomeCategoryId: null,
              charges: createDto.investmentCharges,
              commission: createDto.investmentCommission,
              incomeCategoryId: createDto.investmentIncomeCategoryId,
            })
          : null;
      // A payee or security id the FK would accept from another user.
      await assertPayeeOwned(m, userId, transactionData.payeeId);
      await assertSecurityOwned(
        m,
        userId,
        isInvestment ? transactionData.investmentSecurityId : null,
      );
      const repo = m.getRepository(ScheduledTransaction);
      const scheduledTransaction = repo.create({
        ...transactionData,
        amount: scheduleAmount,
        amountIsEstimated: createDto.amountIsEstimated === true,
        writtenByDelegate: options.actorIsDelegate === true,
        // The DTO accepts "example.com"; the post dialog links to it, and a
        // schemeless href resolves relative to the current page.
        paymentWebsite: normalizeWebsite(createDto.paymentWebsite) ?? null,
        userId,
        customRecurrence,
        nextDueDate,
        startDate,
        totalOccurrences: transactionData.occurrencesRemaining,
        // A transfer may carry an optional category of any type (see #743):
        // it is stored on the schedule and applied to both legs when posted
        // (INV-CATEGORY-002). Only splits (category lives on each split) and
        // investments null it out here.
        categoryId:
          hasSplits || isInvestment ? null : transactionData.categoryId,
        originalAmount: scheduleFx.originalAmount,
        originalCurrencyCode: scheduleFx.originalCurrencyCode,
        exchangeRate: scheduleFx.exchangeRate,
        isSplit: hasSplits && !isTransfer,
        isTransfer: isTransfer || false,
        transferAccountId: isTransfer ? transferAccountId : null,
        isInvestment: isInvestment || false,
        investmentAction: isInvestment
          ? (transactionData.investmentAction as InvestmentAction)
          : null,
        investmentSecurityId: isInvestment
          ? transactionData.investmentSecurityId || null
          : null,
        // A funding account only belongs on a BUY/SELL; storing one on any other
        // action is what later misroutes the posted cash (issue #1154).
        investmentFundingAccountId:
          isInvestment &&
          FUNDING_ACCOUNT_ACTIONS.has(
            transactionData.investmentAction as InvestmentAction,
          )
            ? transactionData.investmentFundingAccountId || null
            : null,
        investmentQuantity:
          isInvestment && transactionData.investmentQuantity !== undefined
            ? transactionData.investmentQuantity
            : null,
        investmentPrice:
          isInvestment && transactionData.investmentPrice !== undefined
            ? transactionData.investmentPrice
            : null,
        investmentCommission: investmentCharges
          ? investmentCharges.plan.commission
          : null,
        investmentIncomeCategoryId: investmentCharges?.incomeCategoryId ?? null,
        investmentTotalAmount:
          isInvestment && transactionData.investmentTotalAmount !== undefined
            ? transactionData.investmentTotalAmount
            : null,
        investmentExchangeRate:
          isInvestment && transactionData.investmentExchangeRate !== undefined
            ? transactionData.investmentExchangeRate
            : null,
        investmentExchangeRateFromCurrency: investmentRateProvenance.from,
        investmentExchangeRateToCurrency: investmentRateProvenance.to,
      });

      const savedRow = options.id
        ? await insertUnderId(repo, scheduledTransaction, options.id)
        : await repo.save(scheduledTransaction);

      if (investmentCharges) {
        await writeScheduledInvestmentCharges(
          m,
          userId,
          savedRow.id,
          investmentCharges.plan,
        );
      }

      if (hasSplits && !isTransfer) {
        // Create: the split rates are freshly supplied, so stamp their pair.
        await this.createSplits(
          savedRow.id,
          splits,
          m,
          userId,
          account.id,
          "fresh",
        );
      }

      return savedRow;
    });

    return this.findOne(userId, saved.id);
  }

  /**
   * Refuse a schedule an estimate cannot price (issue #2096,
   * docs/specs/scheduled-amount-estimate.md 2): only a plain, single-category
   * schedule with a payee, in the account's currency or another (issue #2458,
   * section 11), or a transfer to another account (issue #2164, section 10),
   * is estimated, and never auto-posted, because the estimate is a forecast a
   * person confirms when posting.
   */
  private assertEstimatable(
    shape: {
      isSplit: boolean;
      isTransfer: boolean;
      isInvestment: boolean;
      autoPost: boolean;
      payeeId: string | null;
      categoryId: string | null;
      transferAccountId: string | null;
    },
    { requireBasis = true }: { requireBasis?: boolean } = {},
  ): void {
    if (shape.isSplit || shape.isInvestment) {
      throw new BadRequestException(
        tr(
          "errors.scheduled.estimateRequiresPlain",
          "An estimated amount is only available for a single-category transaction or a transfer, not a split or an investment",
        ),
      );
    }
    if (shape.autoPost) {
      throw new BadRequestException(
        tr(
          "errors.scheduled.estimateNoAutoPost",
          "A scheduled transaction with an estimated amount cannot be posted automatically",
        ),
      );
    }
    if (!requireBasis) return;
    if (shape.isTransfer) {
      if (!shape.transferAccountId) {
        throw new BadRequestException(
          tr(
            "errors.scheduled.estimateRequiresTransferAccount",
            "An estimated transfer needs the account it transfers to, to match the transfer history on",
          ),
        );
      }
      return;
    }
    if (!shape.payeeId || !shape.categoryId) {
      throw new BadRequestException(
        tr(
          "errors.scheduled.estimateRequiresPayeeAndCategory",
          "An estimated amount needs a payee and a category to match the payment history on",
        ),
      );
    }
  }

  /**
   * The estimate for the occurrence due on `dueDate`, the snapshot an estimated
   * schedule stores in `amount`; `null` when the estimate is unknown, in which
   * case the caller keeps the amount it has. A foreign-currency bill's
   * (issue #2458) carries the biller-currency figure stored in
   * `original_amount` and the rate it was converted at; null otherwise.
   */
  private async estimatedSnapshot(
    userId: string,
    basis: ScheduleEstimateBasis,
    dueDate: string,
  ): Promise<{
    amount: number;
    originalAmount: number | null;
    exchangeRate: number | null;
  } | null> {
    const estimate = await this.amountEstimates.estimateFor(userId, basis);
    const occurrence = estimatedOccurrenceFor(estimate, ensureYMD(dueDate));
    if (!occurrence) return null;
    return {
      amount: occurrence.amount,
      originalAmount: occurrence.originalAmount ?? null,
      exchangeRate: estimate.entry ? roundFxRate(estimate.entry.rate) : null,
    };
  }

  /**
   * Normalize the foreign-currency entry on a create/update payload against the
   * account currency, and return the trio to persist alongside `amount`.
   *
   * Foreign-currency entry is offered on a plain scheduled transaction only.
   * A transfer already has its own cross-currency handling (each leg is in its
   * own account's currency), an investment carries its own
   * `investmentExchangeRate`, and a split stores per-split amounts in the
   * account currency that could not be re-derived when the rate moves -- so
   * each of those rejects the fields rather than silently dropping them.
   */
  private resolveScheduleFx(
    dto: {
      amount?: number;
      originalAmount?: number | null;
      originalCurrencyCode?: string | null;
      exchangeRate?: number | null;
    },
    accountCurrencyCode: string,
    kind: { isSplit: boolean; isTransfer: boolean; isInvestment: boolean },
  ): {
    originalAmount: number | null;
    originalCurrencyCode: string | null;
    exchangeRate: number;
  } {
    const fx = normalizeFxEntry(
      {
        originalAmount: dto.originalAmount,
        originalCurrencyCode: dto.originalCurrencyCode,
        exchangeRate: dto.exchangeRate,
        amount: Number(dto.amount ?? 0),
      },
      accountCurrencyCode,
    );

    if (
      fx.originalCurrencyCode &&
      (kind.isSplit || kind.isTransfer || kind.isInvestment)
    ) {
      throw new BadRequestException(
        tr(
          "errors.scheduled.fxPlainOnly",
          "A different currency can only be used on a plain scheduled transaction, not a split, transfer or investment",
        ),
      );
    }

    return {
      ...fx,
      exchangeRate: fx.originalCurrencyCode
        ? roundFxRate(Number(dto.exchangeRate))
        : 1,
    };
  }

  /**
   * A schedule cannot name a bond series, so an action that must name one
   * (ADD_SHARES, TRANSFER_IN: no purchase date to infer it from) of a
   * bond-linked security would fail at every posting. Refused when the
   * schedule is written, not at the first due date. BUY and REINVEST infer the
   * series from the posting date and are allowed (they wait for it, see the
   * auto-post cron).
   */
  private async assertBondSeriesNameable(
    userId: string,
    dto: {
      investmentAction?: InvestmentAction | null;
      investmentSecurityId?: string | null;
    },
  ): Promise<void> {
    const action = dto.investmentAction;
    if (
      !action ||
      !dto.investmentSecurityId ||
      seriesRoleOf(action, false) !== "acquisition" ||
      infersSeriesFromDate(action)
    ) {
      return;
    }
    const securityId = dto.investmentSecurityId;
    const program = await withScopedDb(this.dataSource, (m) =>
      programOfSecurity(m, userId, securityId),
    );
    if (program === null) return;
    throw new BadRequestException({
      message: tr(
        "errors.scheduled.bondSeriesNotNameable",
        `A scheduled ${action} of a bond-linked security cannot name the bond series of its shares. Record it as a transaction and choose the series, or schedule a BUY, which takes the series on sale on its date.`,
        { action },
      ),
      errorCode: "SERIES_REQUIRED",
    });
  }

  private validateInvestmentFields(dto: {
    investmentAction?: InvestmentAction | null;
    investmentSecurityId?: string | null;
    investmentQuantity?: number | null;
    investmentPrice?: number | null;
    investmentTotalAmount?: number | null;
    investmentExchangeRate?: number | null;
  }): void {
    const action = dto.investmentAction;
    if (!action) {
      throw new BadRequestException(
        tr(
          "errors.scheduled.investmentActionRequired",
          "Investment action is required for scheduled investment transactions",
        ),
      );
    }
    if (UNSCHEDULABLE_ACTIONS.has(action)) {
      throw new BadRequestException(
        tr(
          "errors.scheduled.actionNotSchedulable",
          `Action ${action} cannot be scheduled`,
          { action },
        ),
      );
    }
    if (SECURITY_REQUIRED_ACTIONS.has(action) && !dto.investmentSecurityId) {
      throw new BadRequestException(
        tr(
          "errors.scheduled.actionRequiresSecurity",
          `Action ${action} requires a security`,
          { action },
        ),
      );
    }
    if (QUANTITY_PRICE_ACTIONS.has(action)) {
      if (
        dto.investmentQuantity === undefined ||
        dto.investmentQuantity === null ||
        Number(dto.investmentQuantity) <= 0
      ) {
        throw new BadRequestException(
          tr(
            "errors.scheduled.actionRequiresPositiveQuantity",
            `Action ${action} requires a positive quantity`,
            { action },
          ),
        );
      }
      if (
        dto.investmentPrice === undefined ||
        dto.investmentPrice === null ||
        Number(dto.investmentPrice) <= 0
      ) {
        throw new BadRequestException(
          tr(
            "errors.scheduled.actionRequiresPositivePrice",
            `Action ${action} requires a positive price`,
            { action },
          ),
        );
      }
    } else if (QUANTITY_ONLY_ACTIONS.has(action)) {
      if (
        dto.investmentQuantity === undefined ||
        dto.investmentQuantity === null ||
        Number(dto.investmentQuantity) <= 0
      ) {
        throw new BadRequestException(
          tr(
            "errors.scheduled.actionRequiresPositiveQuantity",
            `Action ${action} requires a positive quantity`,
            { action },
          ),
        );
      }
    } else if (AMOUNT_ONLY_ACTIONS.has(action)) {
      if (
        dto.investmentTotalAmount === undefined ||
        dto.investmentTotalAmount === null ||
        Number(dto.investmentTotalAmount) <= 0
      ) {
        throw new BadRequestException(
          tr(
            "errors.scheduled.actionRequiresTotalAmount",
            `Action ${action} requires a total amount`,
            { action },
          ),
        );
      }
    }

    // An exchange rate, when present, must be a real rate on every action --
    // zero or negative can never settle (issue #1154 review). A missing rate is
    // fine here: it is resolved for the posting date at post time. Reuses the
    // securities catalog key rather than adding a new one.
    if (
      dto.investmentExchangeRate !== undefined &&
      dto.investmentExchangeRate !== null &&
      (!Number.isFinite(Number(dto.investmentExchangeRate)) ||
        Number(dto.investmentExchangeRate) <= 0)
    ) {
      throw new BadRequestException(
        tr(
          "errors.securities.exchangeRateNotPositive",
          "Exchange rate must be greater than zero",
        ),
      );
    }
  }

  /**
   * Refuse a scheduled amount with more places than its currency carries
   * (INV-MONEY-001): `amount` and every split line against the account's
   * currency, `originalAmount` against its own. Called inside the write's
   * transaction, before the first write; the currency rows are read once, and
   * the account currency's money precision comes back for the split check.
   */
  private async assertScheduleAmountsPrecision(
    m: EntityManager,
    accountCurrencyCode: string,
    amounts: {
      amount?: number | null;
      originalAmount?: number | null;
      originalCurrencyCode?: string | null;
      splits?: readonly { amount: number }[] | null;
    },
  ): Promise<number> {
    const places = await loadCurrencyPlaces(m, [
      accountCurrencyCode,
      amounts.originalCurrencyCode,
    ]);
    if (amounts.amount !== undefined && amounts.amount !== null) {
      assertAmountPrecision(
        amounts.amount,
        precisionCurrencyFor(places, accountCurrencyCode),
        "amount",
      );
    }
    for (const [index, split] of (amounts.splits ?? []).entries()) {
      assertAmountPrecision(
        split.amount,
        precisionCurrencyFor(places, accountCurrencyCode),
        `splits[${index}].amount`,
      );
    }
    if (
      amounts.originalAmount !== undefined &&
      amounts.originalAmount !== null &&
      amounts.originalCurrencyCode
    ) {
      assertAmountPrecision(
        amounts.originalAmount,
        precisionCurrencyFor(places, amounts.originalCurrencyCode),
        "originalAmount",
      );
    }
    return moneyDecimalsForCode(places, accountCurrencyCode);
  }

  private validateSplits(
    splits: CreateScheduledTransactionSplitDto[],
    transactionAmount: number,
    decimals: number,
  ): void {
    validateSplitAmountSum(splits, transactionAmount, {
      decimals,
      allowSinglePassthrough: true,
      isPassthrough: (s) => {
        const split = s as CreateScheduledTransactionSplitDto;
        return Boolean(split.transferAccountId || split.investment);
      },
    });
  }

  /**
   * Each existing investment split's stored rate and the pair it recorded, keyed
   * by security id (issue #1167). All splits for one security share one pair, so
   * the map is unambiguous; only splits that carry a rate and a complete pair are
   * included. The rate is kept so the update can tell a *resent-unchanged* rate
   * (carry the old pair forward) from a *genuinely re-entered* one (stamp the
   * current pair) -- provenance belongs to the rate+pair tuple, not the security.
   */
  // Provenance carry-forward is keyed by security id AND the stored rate, never
  // by security id alone (issue #1167 F5-3). One schedule can hold two investment
  // splits for the *same* security with *different* stored rates; keyed by
  // security alone the second overwrites the first, so the first's resent-unchanged
  // rate no longer matches any entry and is wrongly treated as "changed" -- which
  // stamps the current pair onto a stale rate. The rate is part of the identity of
  // the tuple whose pair we are preserving, so it belongs in the key.
  private provenanceKey(securityId: string, rate: number): string {
    return `${securityId}::${rate}`;
  }

  /**
   * Provenance carry-forward source (issue #1167 F4). Indexed two ways:
   *   - `byId`: the split's stable id -> its recorded {rate, pair}. This is the
   *     authoritative correlation -- the client echoes the source split's id so a
   *     user-changed rate is distinguished from an unchanged one by *identity*,
   *     not by matching rate values (two same-security splits swapping rates
   *     collide under a value key).
   *   - `byKey`: `provenanceKey(securityId, rate)` -> pair. The fallback for a
   *     client that sends no `sourceSplitId` (older UI, or the general form),
   *     which still carries an unchanged rate's pair the way F5-3 did.
   *
   * `byId` includes a legacy row whose pair is NULL (a rate stored before #1167
   * backfilled no provenance), carrying `from: null, to: null` (R7-F2). Identity
   * must exist independently of whether provenance does: otherwise an unchanged
   * legacy scalar is absent from `byId`, treated as fresh on a cosmetic edit, and
   * stamped with the current pair -- re-blessing exactly the stale rate #1167
   * forbids. `byKey` still carries only complete pairs (a null pair cannot be
   * "carried" by value), and only of a line with a security: one without
   * (interest, an other expense) is known by its id alone.
   */
  private buildSplitProvenanceSource(splits: ScheduledTransactionSplit[]): {
    byId: Map<
      string,
      { rate: number | null; from: string | null; to: string | null }
    >;
    byKey: Map<string, { from: string; to: string }>;
  } {
    const byId = new Map<
      string,
      { rate: number | null; from: string | null; to: string | null }
    >();
    const byKey = new Map<string, { from: string; to: string }>();
    for (const s of splits) {
      const isInvestmentRate =
        s.kind === SplitKind.INVESTMENT &&
        s.investmentExchangeRate !== null &&
        s.investmentExchangeRate !== undefined;
      if (isInvestmentRate) {
        const rate = Number(s.investmentExchangeRate);
        const from = s.investmentExchangeRateFromCurrency ?? null;
        const to = s.investmentExchangeRateToCurrency ?? null;
        if (from && to && s.investmentSecurityId) {
          byKey.set(this.provenanceKey(s.investmentSecurityId, rate), {
            from,
            to,
          });
        }
        if (s.id) byId.set(s.id, { rate, from, to });
      } else if (s.id) {
        // Every source split has an identity, even one that carried no investment
        // rate (a category/transfer split, or an investment line with no stored
        // rate). Recording it with rate=null lets the decision tell "a valid line
        // converted into an investment, whose new rate is fresh" (R9-F2) from "a
        // claimed id that does not exist" (unverifiable, R7-F2).
        byId.set(s.id, { rate: null, from: null, to: null });
      }
    }
    return { byId, byKey };
  }

  /**
   * Build the same provenance source shape from an occurrence override's stored
   * jsonb splits (issue #1167 R9), so `createOverride`/`updateOverride` decide by
   * the same rule as scheduled splits. Every split with an id is recorded; a line
   * with no investment rate carries rate=null.
   */
  private buildOverrideProvenanceSource(
    splits: OverrideSplit[] | null | undefined,
  ): {
    byId: Map<
      string,
      { rate: number | null; from: string | null; to: string | null }
    >;
    byKey: Map<string, { from: string; to: string }>;
  } {
    const byId = new Map<
      string,
      { rate: number | null; from: string | null; to: string | null }
    >();
    const byKey = new Map<string, { from: string; to: string }>();
    for (const s of splits ?? []) {
      const inv = s.investment;
      if (inv && inv.exchangeRate !== null && inv.exchangeRate !== undefined) {
        const rate = Number(inv.exchangeRate);
        const from = inv.exchangeRateFromCurrency ?? null;
        const to = inv.exchangeRateToCurrency ?? null;
        if (from && to && inv.securityId) {
          byKey.set(this.provenanceKey(inv.securityId, rate), { from, to });
        }
        if (s.id) byId.set(s.id, { rate, from, to });
      } else if (s.id) {
        byId.set(s.id, { rate: null, from: null, to: null });
      }
    }
    return { byId, byKey };
  }

  /**
   * The single provenance decision (issue #1167 R9), shared by create and update
   * of both scheduled splits and occurrence overrides -- there is exactly one
   * rule, so it cannot drift between the four write paths.
   *
   * Given an incoming investment line (its claimed source id, its `rateExplicit`
   * new-line/edit marker, its security and rate) and the source rows it may
   * continue, return the currency pair to persist beside its rate:
   *   - a matched source whose stored investment rate is unchanged, and the user
   *     did not re-enter it (`!rateExplicit`), preserves the source pair exactly
   *     (including a legacy null/null -- never re-derive a stale scalar's pair);
   *   - a matched source that was NOT an investment-with-rate (a converted
   *     category/transfer line, `src.rate === null`), a changed rate, or an
   *     explicit re-entry, stamps the current pair;
   *   - a claimed id that matches nothing is unverifiable -> unprovenanced;
   *   - no id but `rateExplicit` (a genuinely new line) stamps the current pair;
   *   - no id, unmarked: carry a still-complete pair by exact security+rate, else
   *     leave unprovenanced so posting re-resolves (never stamp, R8-F2).
   */
  private async decideSplitProvenance(
    incoming: {
      sourceSplitId?: string | null;
      rateExplicit?: boolean;
      // Null for a security-less investment split (e.g. INTEREST): the source
      // currency is the account's, resolvable server-side, but there is no
      // security to key the value-carry fallback by.
      securityId: string | null;
      rate: number;
    },
    source: {
      byId: Map<
        string,
        { rate: number | null; from: string | null; to: string | null }
      >;
      byKey: Map<string, { from: string; to: string }>;
    },
    stampCurrent: () => Promise<{ from: string | null; to: string | null }>,
  ): Promise<{ from: string | null; to: string | null }> {
    if (incoming.sourceSplitId) {
      const src = source.byId.get(incoming.sourceSplitId);
      if (!src) return { from: null, to: null };
      if (
        src.rate !== null &&
        src.rate === incoming.rate &&
        !incoming.rateExplicit
      ) {
        return { from: src.from, to: src.to };
      }
      // A matched source that carried NO investment rate (src.rate === null: a
      // category/transfer line, or a legacy investment split with unknown FX)
      // acquires the current pair only when the rate is proven fresh -- the user
      // marked it `rateExplicit`. Otherwise it stays unprovenanced and posting
      // re-resolves it: stamping here would bless a synthetic scalar (e.g. a null
      // rate the client serialized as 1) as the current cross-currency rate
      // (issue #1167 R10-F1).
      if (src.rate === null && !incoming.rateExplicit) {
        return { from: null, to: null };
      }
      return stampCurrent();
    }
    if (incoming.rateExplicit) return stampCurrent();
    // The value-carry fallback is keyed by security: without one (a security-less
    // split with no sourceSplitId and no explicit intent) there is nothing to
    // match against, so the rate is unprovenanced and posting re-resolves it --
    // never the client-echoed pair.
    if (incoming.securityId === null) return { from: null, to: null };
    const carried = source.byKey.get(
      this.provenanceKey(incoming.securityId, incoming.rate),
    );
    return carried
      ? { from: carried.from, to: carried.to }
      : { from: null, to: null };
  }

  /**
   * What each line stores as its brokerage, in line order: null for a line
   * that is no investment, and for one trading in the brokerage linked to the
   * schedule's own account. Refuses a line whose posting could not say where
   * it trades, and an action no split holds.
   *
   * `historyAccountIds` are the brokerages the schedule's stored lines trade
   * in (`storedLineBrokerages`): closing one must not stop the person renaming
   * or deactivating the schedule. The posting still refuses a closed account.
   */
  private async resolveScheduledLineBrokerages(
    m: EntityManager,
    userId: string,
    accountId: string,
    lines: readonly ({
      readonly action: InvestmentAction;
      readonly brokerageAccountId?: string | null;
    } | null)[],
    historyAccountIds?: ReadonlySet<string>,
  ): Promise<(string | null)[]> {
    const investments = lines.flatMap((line) => (line ? [line] : []));
    if (investments.length === 0) return lines.map(() => null);
    for (const line of investments) assertActionAllowedInSplit(line.action);
    const parent = await this.accountsService.findOne(userId, accountId);
    await resolveLineBrokerages(
      m,
      userId,
      parent,
      investments.map((line) => line.brokerageAccountId),
      { historyAccountIds },
    );
    return lines.map((line) =>
      line ? storedLineBrokerageId(parent, line.brokerageAccountId) : null,
    );
  }

  /**
   * The brokerages a schedule's stored lines trade in: the one each names, or
   * the one linked to the schedule's stored account for a line naming none.
   */
  private async storedLineBrokerages(
    m: EntityManager,
    userId: string,
    storedAccountId: string,
    storedLines: readonly ScheduledTransactionSplit[],
  ): Promise<ReadonlySet<string>> {
    const investments = storedLines.filter(
      (line) => line.kind === SplitKind.INVESTMENT,
    );
    if (investments.length === 0) return new Set();
    const ids = investments.flatMap((line) =>
      line.investmentBrokerageAccountId
        ? [line.investmentBrokerageAccountId]
        : [],
    );
    if (ids.length === investments.length) return new Set(ids);
    const account = await m.getRepository(Account).findOne({
      where: { id: storedAccountId, userId },
    });
    const linked = account ? linkedBrokerageOf(account) : null;
    return new Set(linked ? [...ids, linked] : ids);
  }

  private async createSplits(
    scheduledTransactionId: string,
    splits: CreateScheduledTransactionSplitDto[],
    manager: EntityManager,
    // The owner and the parent schedule's account, needed to record the
    // currency-pair provenance of any per-split investment rate (issue #1167).
    // An embedded investment split settles in the parent's account, whichever
    // brokerage the line trades in (`lineSettlementAccounts`).
    userId: string,
    accountId: string,
    // How to record the currency-pair provenance of each per-split investment
    // rate (issue #1167):
    //   - "fresh" (schedule create): the rate is genuinely new, so stamp the
    //     current settlement pair.
    //   - a `SplitProvenanceSource` (schedule update): provenance belongs to the
    //     rate+pair tuple, so only a *resent-unchanged* rate carries the old pair
    //     forward -- a rate whose pair is unchanged keeps working, and one whose
    //     currency has since changed is caught at posting because its old pair no
    //     longer matches. A *changed* rate (the user re-entered it) or a new
    //     security is fresh, so it stamps the current pair. Which incoming split
    //     "is" which old split is decided by `sourceSplitId` identity (F4), with a
    //     value-key fallback for a client that sends none.
    provenanceSource:
      | "fresh"
      | {
          byId: Map<
            string,
            { rate: number | null; from: string | null; to: string | null }
          >;
          byKey: Map<string, { from: string; to: string }>;
        },
    // The investment lines' templates the split lines being replaced held
    // (docs/specs/investment-charges.md 2.4); none for a new schedule.
    templates: readonly ScheduledSplitTemplate[] = [],
    // The brokerages those lines traded in (`storedLineBrokerages`).
    historyBrokerageIds?: ReadonlySet<string>,
  ): Promise<ScheduledTransactionSplit[]> {
    const savedSplits: ScheduledTransactionSplit[] = [];

    // The callers fit the lines before their first write; again here, for
    // the lines this writes (re-entrant, and what the category-fit guard reads).
    await fitScheduledSplitCategories(manager, userId, splits);

    // Each investment line's template lines, commission and income category,
    // or the refusal a manual entry of the line would get, before the first
    // split row is written. A line that states neither keeps the template of
    // the split it continues.
    const investmentLine = (split: CreateScheduledTransactionSplitDto) =>
      scheduledSplitKind(split) === SplitKind.INVESTMENT && split.investment
        ? split.investment
        : null;
    // The brokerage each investment line trades in, or the refusal its posting
    // would give, before the first split row is written.
    const brokerageIds = await this.resolveScheduledLineBrokerages(
      manager,
      userId,
      accountId,
      splits.map((split) => investmentLine(split)),
      historyBrokerageIds,
    );
    const matched = matchSplitTemplates(
      templates,
      splits.map((split) => {
        const investment = investmentLine(split);
        return investment
          ? {
              sourceId: split.sourceSplitId,
              action: investment.action,
              securityId: investment.securityId || null,
            }
          : null;
      }),
    );
    const chargeResolutions: (Awaited<
      ReturnType<typeof resolveScheduledSplitCharges>
    > | null)[] = [];
    for (const [index, split] of splits.entries()) {
      const investment = investmentLine(split);
      chargeResolutions.push(
        investment
          ? await resolveScheduledSplitCharges(
              manager,
              userId,
              {
                action: investment.action,
                charges: investment.charges,
                commission: investment.commission,
                incomeCategoryId: investment.incomeCategoryId,
              },
              matched[index],
            )
          : null,
      );
    }

    // Batch-fetch every tag referenced across all splits so the per-split
    // tag assignment doesn't trigger one `findBy(Tag, ...)` query per row
    // (the prior N+1 pattern).
    const allTagIds = Array.from(
      new Set(splits.flatMap((s) => s.tagIds ?? [])),
    );
    const tagsById =
      allTagIds.length > 0
        ? new Map(
            (await manager.findBy(Tag, { id: In(allTagIds) })).map((t) => [
              t.id,
              t,
            ]),
          )
        : new Map<string, Tag>();

    for (const [splitIndex, split] of splits.entries()) {
      const inferredKind = scheduledSplitKind(split);
      const charges = chargeResolutions[splitIndex];

      const isInvestmentSplit =
        inferredKind === SplitKind.INVESTMENT && !!split.investment;
      const splitHasRate =
        isInvestmentSplit && split.investment!.exchangeRate != null;
      let investmentRateProvenance: {
        from: string | null;
        to: string | null;
      } = { from: null, to: null };
      if (splitHasRate) {
        const incomingRate = Number(split.investment!.exchangeRate);
        // A line without a security (interest, an other expense) converts
        // from its brokerage's own currency, so its rate has a pair as well.
        const securityId = split.investment!.securityId ?? null;
        const stampCurrent = () =>
          this.effectiveAmounts.resolveInvestmentRateProvenance(
            userId,
            incomingRate,
            {
              ...lineSettlementAccounts(accountId, brokerageIds[splitIndex]),
              securityId,
            },
          );
        investmentRateProvenance =
          provenanceSource === "fresh"
            ? // A brand-new schedule: every line's rate is for the current pair.
              await stampCurrent()
            : await this.decideSplitProvenance(
                {
                  sourceSplitId: split.sourceSplitId,
                  rateExplicit: split.rateExplicit,
                  securityId,
                  rate: incomingRate,
                },
                provenanceSource,
                stampCurrent,
              );
      }

      // A security id the FK would accept from another user; the one writer of
      // a schedule's split rows, on create and on update.
      if (inferredKind === SplitKind.INVESTMENT) {
        await assertSecurityOwned(
          manager,
          userId,
          split.investment?.securityId,
        );
      }

      const entity = manager.create(ScheduledTransactionSplit, {
        scheduledTransactionId,
        kind: inferredKind,
        // A category line's category, and a transfer line's (of any type);
        // an investment line holds none.
        categoryId:
          inferredKind === SplitKind.INVESTMENT
            ? null
            : split.categoryId || null,
        transferAccountId:
          inferredKind === SplitKind.TRANSFER
            ? split.transferAccountId || null
            : null,
        amount: split.amount,
        memo: split.memo || null,
        investmentAction:
          inferredKind === SplitKind.INVESTMENT && split.investment
            ? split.investment.action
            : null,
        investmentSecurityId:
          inferredKind === SplitKind.INVESTMENT && split.investment
            ? split.investment.securityId || null
            : null,
        investmentBrokerageAccountId: brokerageIds[splitIndex],
        investmentQuantity:
          inferredKind === SplitKind.INVESTMENT && split.investment
            ? (split.investment.quantity ?? null)
            : null,
        investmentPrice:
          inferredKind === SplitKind.INVESTMENT && split.investment
            ? (split.investment.price ?? null)
            : null,
        investmentCommission: charges ? charges.plan.commission : null,
        investmentIncomeCategoryId: charges?.incomeCategoryId ?? null,
        investmentExchangeRate:
          inferredKind === SplitKind.INVESTMENT && split.investment
            ? (split.investment.exchangeRate ?? null)
            : null,
        investmentExchangeRateFromCurrency: investmentRateProvenance.from,
        investmentExchangeRateToCurrency: investmentRateProvenance.to,
      });

      const saved = await manager.save(entity);
      if (charges) {
        await writeScheduledSplitCharges(
          manager,
          userId,
          scheduledTransactionId,
          saved.id,
          charges.lines,
        );
      }

      if (split.tagIds && split.tagIds.length > 0) {
        saved.tags = split.tagIds
          .map((id) => tagsById.get(id))
          .filter((t): t is Tag => t != null);
        await manager.save(saved);
      }

      savedSplits.push(saved);
    }

    return savedSplits;
  }

  async findAll(userId: string): Promise<ScheduledTransactionReadModel[]> {
    const rows = await withScopedDb(this.dataSource, async (m) => {
      const transactions = await m
        .getRepository(ScheduledTransaction)
        .createQueryBuilder("st")
        .leftJoinAndSelect("st.account", "account")
        .leftJoinAndSelect("st.payee", "payee")
        .leftJoinAndSelect("st.category", "category")
        .leftJoinAndSelect("st.transferAccount", "transferAccount")
        .leftJoinAndSelect("st.investmentSecurity", "investmentSecurity")
        .leftJoinAndSelect(
          "st.investmentFundingAccount",
          "investmentFundingAccount",
        )
        .leftJoinAndSelect("st.splits", "splits")
        .leftJoinAndSelect("splits.category", "splitCategory")
        .leftJoinAndSelect("splits.transferAccount", "splitTransferAccount")
        .leftJoinAndSelect("splits.tags", "splitTags")
        .leftJoinAndSelect(
          "splits.investmentSecurity",
          "splitInvestmentSecurity",
        )
        .where("st.userId = :userId", { userId })
        .orderBy("st.nextDueDate", "ASC")
        .getMany();

      if (transactions.length === 0) {
        return [];
      }
      await attachScheduledInvestmentCharges(m, userId, transactions);
      await attachScheduledSplitCharges(
        m,
        userId,
        transactions.flatMap((row) => row.splits ?? []),
      );

      const txDueDates = new Map<string, string>();
      const txIds = transactions.map((t) => {
        const d = ensureYMD(t.nextDueDate);
        txDueDates.set(t.id, d);
        return t.id;
      });

      const nextOverridesQuery = m
        .getRepository(ScheduledTransactionOverride)
        .createQueryBuilder("override")
        .leftJoinAndSelect("override.category", "category");

      const orConditions: string[] = [];
      const params: Record<string, string> = {};
      txIds.forEach((id, i) => {
        orConditions.push(
          `(override.scheduledTransactionId = :id${i} AND override.originalDate = :date${i})`,
        );
        params[`id${i}`] = id;
        params[`date${i}`] = txDueDates.get(id)!;
      });
      nextOverridesQuery.where(orConditions.join(" OR "), params);

      const allNextOverrides = await nextOverridesQuery.getMany();
      const nextOverrideMap = new Map<string, ScheduledTransactionOverride>();
      for (const o of allNextOverrides) {
        nextOverrideMap.set(o.scheduledTransactionId, o);
      }

      // Fetch ALL future overrides (on or after each transaction's nextDueDate)
      const allFutureOverrides = await m
        .getRepository(ScheduledTransactionOverride)
        .createQueryBuilder("override")
        .leftJoinAndSelect("override.category", "category")
        .where("override.scheduledTransactionId IN (:...txIds)", { txIds })
        .orderBy("override.originalDate", "ASC")
        .getMany();

      // Group overrides by transaction and filter to future-only
      const futureOverridesMap = new Map<
        string,
        ScheduledTransactionOverride[]
      >();
      const countMap = new Map<string, number>();
      for (const o of allFutureOverrides) {
        const dueDate = txDueDates.get(o.scheduledTransactionId);
        if (!dueDate) continue;
        const origDate = String(o.originalDate).split("T")[0];
        if (origDate >= dueDate) {
          const list = futureOverridesMap.get(o.scheduledTransactionId) || [];
          list.push(o);
          futureOverridesMap.set(o.scheduledTransactionId, list);
          countMap.set(
            o.scheduledTransactionId,
            (countMap.get(o.scheduledTransactionId) || 0) + 1,
          );
        }
      }

      // The payroll deduction figures ride the same read so the forecast
      // needs no second fetch (docs/specs/payroll-deductions.md section 5.3).
      const payrollDeductions = await loadScheduledPayrollDeductions(
        m,
        userId,
        transactions,
        todayYMD(),
      );

      return transactions.map((transaction) => ({
        ...transaction,
        overrideCount: countMap.get(transaction.id) || 0,
        nextOverride: nextOverrideMap.get(transaction.id) || null,
        futureOverrides: futureOverridesMap.get(transaction.id) || [],
        payrollDeductions: payrollDeductions.get(transaction.id) ?? [],
      }));
    });

    // Resolve the effective amount for each schedule OUTSIDE the list
    // transaction (issue #1167). The provider-capable rate path can perform an
    // external fetch and persist the result, which must not run inside the long
    // read transaction. `ScheduledEffectiveAmountService` owns the FX caches, the
    // provenance rules and the combination of rate and stored scalar, so this
    // list read and every other consumer (AI, MCP, dashboard, budget, reports)
    // read one server-authoritative answer rather than each deriving its own
    // (issue #1247).
    const effective = await this.effectiveAmounts.resolveMany(userId, rows);
    // The history estimate of each estimated schedule (issue #2096), read
    // after the list transaction like the resolver; it reads stored rates
    // only, so it never waits on a provider.
    const estimates = await this.estimatesFor(userId, rows);

    const listed = rows.map((row) => {
      const resolved = effective.get(row.id)!;
      const estimate = estimates.get(row.id) ?? null;
      // Each override that carries an investment gets its own effective total
      // too (#1167 F5-2): a per-occurrence override is FX-sensitive the same way
      // the base schedule is, and its stored `amount` is a stale snapshot once a
      // security's currency changes. Return new objects rather than mutating the
      // loaded entities in place (immutability rule): the override entities are
      // shared read models, and stamping a derived field onto them here mutates
      // what other readers of the same transaction hold.
      const augmentOverride = (override: ScheduledTransactionOverride) => {
        const own = resolved.overrides.get(overrideEffectiveKey(override));
        // An override that states no amount of its own follows the estimate
        // for the month it falls in, exactly as the occurrence expansion
        // prices it.
        if (estimate && occurrenceFollowsEstimate(row, override)) {
          const amount = estimatedAmountFor(
            estimate,
            ensureYMD(override.overrideDate),
          );
          return {
            ...override,
            investmentForecastAmount: null,
            effectiveAmount: amount,
            effectiveAmountComplete: amount !== null,
            effectiveDirectionAmount: amount,
          };
        }
        return {
          ...override,
          investmentForecastAmount: own?.investmentForecastAmount ?? null,
          effectiveAmount: own?.effective.amount ?? null,
          effectiveAmountComplete: own?.effective.complete ?? false,
          effectiveDirectionAmount: own?.effective.directionAmount ?? null,
        };
      };
      // An estimated schedule's base is its estimate for the next occurrence's
      // slot: the figure every "what is coming up" surface shows.
      const base = estimate
        ? (() => {
            const amount = estimatedAmountFor(
              estimate,
              ensureYMD(row.nextDueDate),
            );
            return {
              amount,
              complete: amount !== null,
              currencyCode: estimate.currencyCode,
              directionAmount: amount,
            };
          })()
        : resolved.base;
      return {
        ...row,
        nextOverride: row.nextOverride
          ? augmentOverride(row.nextOverride)
          : null,
        futureOverrides: row.futureOverrides?.map(augmentOverride),
        nextOccurrenceAutoPosts: occurrenceAutoPosts(row, row.nextOverride),
        investmentForecastExchangeRate: resolved.investmentForecastExchangeRate,
        investmentForecastAmount: resolved.investmentForecastAmount,
        effectiveAmount: base.amount,
        effectiveAmountComplete: base.complete,
        effectiveCurrencyCode: base.currencyCode,
        // The account that effective amount belongs to, so no client has to
        // re-derive "which account settles this" (issue #1247).
        settlementAccountId: resolved.settlementAccountId,
        // Whether the direction is derivable at all, so a client never has to
        // reach for the snapshot's sign (issue #1247 re-audit).
        effectiveDirectionAmount: base.directionAmount,
        // From the earliest date an occurrence falls on: the cursor, or an
        // override that moved one earlier.
        amountEstimate: estimate
          ? estimateReadModel(
              estimate,
              todayYMD(),
              (row.futureOverrides ?? []).reduce((earliest, o) => {
                const date = ensureYMD(o.overrideDate);
                return date < earliest ? date : earliest;
              }, ensureYMD(row.nextDueDate)),
            )
          : null,
      };
    });
    if (!listed.some((row) => row.payrollDeductions.length > 0)) return listed;
    return withScopedDb(this.dataSource, (m) =>
      withNextPaychequeAmounts(m, userId, listed),
    );
  }

  /**
   * The history estimate of every estimated row, keyed by schedule id; a
   * row's `nextOverride` says where its next occurrence falls.
   */
  private async estimatesFor(
    userId: string,
    rows: (ScheduledTransaction & {
      nextOverride?: { overrideDate: string } | null;
    })[],
  ): Promise<Map<string, ScheduleAmountEstimate>> {
    const bases = new Map<string, ScheduleEstimateBasis>();
    for (const row of rows) {
      if (!row.amountIsEstimated) continue;
      bases.set(
        row.id,
        estimateBasisOf(
          row,
          row.nextOverride ? ensureYMD(row.nextOverride.overrideDate) : null,
        ),
      );
    }
    if (bases.size === 0) return new Map();
    return this.amountEstimates.estimateMany(userId, bases);
  }

  /**
   * The estimate a schedule on `accountId` paying `payeeId` in `categoryId`,
   * or transferring to `transferAccountId`, would carry: the schedule form's
   * preview (issues #2096, #2164). The same service, basis and rounding as
   * the saved schedule's read, so the preview is what the save will show.
   */
  async previewAmountEstimate(
    userId: string,
    query: {
      accountId: string;
      payeeId: string | null;
      categoryId: string | null;
      /** A transfer's destination; matched on instead of payee and category. */
      transferAccountId?: string | null;
      /** A transfer's frequency: a card's statement cycle is monthly. */
      frequency?: FrequencyType;
      /** The form's next due date, so an overdue one has its month. */
      nextDueDate?: string;
      /** A bill's foreign entry currency (issue #2458). */
      originalCurrencyCode?: string | null;
    },
  ): Promise<ScheduleAmountEstimateReadModel> {
    const account = await this.accountsService.findOne(userId, query.accountId);
    if (query.transferAccountId) {
      // The pair the save refuses is refused here too: the preview answers
      // only a shape the commit would accept.
      assertDistinctTransferAccounts(query.accountId, query.transferAccountId);
      await this.accountsService.findOne(userId, query.transferAccountId);
    }
    const estimate = await this.amountEstimates.estimateFor(
      userId,
      estimateBasisOf({
        payeeId: query.payeeId,
        categoryId: query.categoryId,
        currencyCode: account.currencyCode,
        accountId: query.accountId,
        isTransfer: !!query.transferAccountId,
        transferAccountId: query.transferAccountId ?? null,
        frequency: query.frequency ?? "MONTHLY",
        nextDueDate: query.nextDueDate ?? todayYMD(),
        originalCurrencyCode: query.transferAccountId
          ? null
          : (query.originalCurrencyCode ?? null),
      }),
    );
    return estimateReadModel(estimate, todayYMD(), query.nextDueDate);
  }

  async findOne(userId: string, id: string): Promise<ScheduledTransaction> {
    const scheduled = await withScopedDb(this.dataSource, async (m) => {
      const row = await m.getRepository(ScheduledTransaction).findOne({
        where: { id, userId },
        relations: INVESTMENT_RELATIONS,
      });
      // The trade's template lines and income category travel with it.
      if (row) {
        await attachScheduledInvestmentCharges(m, userId, [row]);
        await attachScheduledSplitCharges(m, userId, row.splits ?? []);
      }
      return row;
    });

    if (!scheduled) {
      throw new NotFoundException(
        tr(
          "errors.scheduled.notFound",
          `Scheduled transaction with ID ${id} not found`,
          { id },
        ),
      );
    }

    return scheduled;
  }

  /**
   * `findOne` for the client, plus whether anything about this schedule will
   * post itself: the schedule's own `auto_post`, or an upcoming occurrence
   * whose override opts in (`auto_post = true` on a slot at or after
   * `next_due_date`). A loan bill with a payment-matching rule warns on it,
   * since the bill and the matched bank debit would both pay that
   * installment.
   */
  async findOneForClient(
    userId: string,
    id: string,
  ): Promise<ScheduledTransaction & { anyOccurrenceAutoPosts: boolean }> {
    const scheduled = await this.findOne(userId, id);
    const optedIn = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(ScheduledTransactionOverride)
        .createQueryBuilder("o")
        .where("o.scheduledTransactionId = :id", { id })
        .andWhere("o.originalDate >= :next", {
          next: ensureYMD(scheduled.nextDueDate),
        })
        .andWhere("o.autoPost = :on", { on: true })
        .getCount(),
    );
    return {
      ...scheduled,
      anyOccurrenceAutoPosts: scheduled.autoPost || optedIn > 0,
    };
  }

  /**
   * Whether the schedule row is still there, read under the owner's context.
   *
   * The auto-post cron asks this after a NotFoundException to tell "the
   * schedule is gone" (posted and removed by another replica, or deleted) from
   * "something the schedule points at is gone" (an account or security), which
   * throw the same exception. A read that fails answers `true`: an unknown
   * outcome must reach the user as an alert, never be skipped as "gone".
   */
  private async scheduleStillExists(
    userId: string,
    id: string,
  ): Promise<boolean> {
    try {
      const count = await withUserContext(userId, () =>
        withScopedDb(this.dataSource, (m) =>
          m
            .getRepository(ScheduledTransaction)
            .count({ where: { id, userId } }),
        ),
      );
      return count > 0;
    } catch {
      return true;
    }
  }

  async findDue(userId: string): Promise<ScheduledTransaction[]> {
    const today = todayYMD();

    return withScopedDb(this.dataSource, async (m) => {
      const candidates = await m.getRepository(ScheduledTransaction).find({
        where: {
          userId,
          isActive: true,
          nextDueDate: LessThanOrEqual(today) as any,
        },
        relations: INVESTMENT_RELATIONS,
        order: { nextDueDate: "ASC" },
      });

      // Defer candidates whose next occurrence has an override pushing the
      // effective date past today.
      const postponedIds = await this.findPostponedIds(
        candidates.map((t) => t.id),
        today,
      );
      const dueByDate = candidates.filter((t) => !postponedIds.has(t.id));

      // Also find transactions with overrides that moved the date earlier
      const overrideDueIds = await m
        .getRepository(ScheduledTransactionOverride)
        .createQueryBuilder("o")
        .innerJoin("o.scheduledTransaction", "st")
        .where("o.overrideDate <= :today", { today })
        .andWhere("o.originalDate = st.nextDueDate")
        .andWhere("st.userId = :userId", { userId })
        .andWhere("st.isActive = :active", { active: true })
        .select("st.id", "id")
        .distinct(true)
        .getRawMany();

      const dueByDateIds = new Set(dueByDate.map((t) => t.id));
      const overrideOnlyIds = overrideDueIds
        .map((r) => r.id as string)
        .filter((id) => !dueByDateIds.has(id));

      if (overrideOnlyIds.length === 0) {
        return dueByDate;
      }

      const overrideDueTransactions = await m
        .getRepository(ScheduledTransaction)
        .find({
          where: overrideOnlyIds.map((id) => ({ id })),
          relations: INVESTMENT_RELATIONS,
        });

      return [...dueByDate, ...overrideDueTransactions];
    });
  }

  async findUpcoming(
    userId: string,
    days: number = 30,
  ): Promise<ScheduledTransaction[]> {
    // The window is over EFFECTIVE occurrence dates (INV-OCCURRENCE-003): a bill
    // moved from Dec 15 to Nov 20 belongs to a 30-day window on Nov 1, and a
    // slot moved out of the window does not.
    const occurrences = await this.occurrences.findOccurrences(userId, {
      through: addDaysYMD(todayYMD(), days),
      maxOccurrences: 1,
    });
    const ids = occurrences.map((o) => o.scheduledTransactionId);
    if (ids.length === 0) return [];

    const rows = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(ScheduledTransaction)
        .createQueryBuilder("st")
        .leftJoinAndSelect("st.account", "account")
        .leftJoinAndSelect("st.payee", "payee")
        .leftJoinAndSelect("st.category", "category")
        .leftJoinAndSelect("st.transferAccount", "transferAccount")
        .leftJoinAndSelect("st.investmentSecurity", "investmentSecurity")
        .leftJoinAndSelect(
          "st.investmentFundingAccount",
          "investmentFundingAccount",
        )
        .leftJoinAndSelect("st.splits", "splits")
        .leftJoinAndSelect("splits.category", "splitCategory")
        .leftJoinAndSelect("splits.transferAccount", "splitTransferAccount")
        .leftJoinAndSelect("splits.tags", "splitTags")
        .leftJoinAndSelect(
          "splits.investmentSecurity",
          "splitInvestmentSecurity",
        )
        .where("st.userId = :userId", { userId })
        .andWhere("st.isActive = :isActive", { isActive: true })
        .andWhere("st.id IN (:...ids)", { ids })
        .getMany(),
    );
    const order = new Map(ids.map((id, i) => [id, i]));
    return rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  }

  /**
   * Curated upcoming bills/deposits payload for AI Assistant and MCP. Both
   * surfaces must return the same shape; the executor and MCP tool are thin
   * adapters around this method.
   *
   * Items are classified by `kind` (bill / deposit / transfer / investment)
   * so the LLM can answer "what bills are due" or "what deposits are coming
   * in" without re-deriving sign or transfer/investment flags.
   */
  async getLlmUpcomingBillsAndDeposits(
    userId: string,
    filter: LlmUpcomingFilter = {},
  ): Promise<LlmUpcomingScheduledResult> {
    const days = filter.days ?? 30;
    const today = todayYMD();
    // The *occurrence* that is next due, not the schedule's template: an
    // occurrence the user re-priced or moved is what will actually post, so
    // reporting the base amount here made the assistant and MCP disagree with
    // the register about a bill the user had already changed (issue #1247).
    // `maxOccurrences: 1` keeps this payload one row per schedule, which is the
    // shape both tool layers publish.
    const occurrences = await this.occurrences.findOccurrences(userId, {
      through: addDaysYMD(today, days),
      maxOccurrences: 1,
    });
    // Everything the window holds that the caller's OTHER filters accept. The
    // rollups are built from this rather than from the kind-filtered list,
    // because an occurrence whose direction is not derivable is exactly what a
    // `kind: "bill"` filter must not be allowed to hide: dropping it first
    // returned a complete-looking `totalUpcomingBills` with
    // `amountsComplete: true`, which is what the tool descriptions promise never
    // happens (issue #1247 re-audit).
    const rollupPairs = occurrences
      .map((occurrence) => ({
        item: toLlmScheduledItem(occurrence, today),
        accounts: occurrenceAccountIds(occurrence),
      }))
      .filter(({ item, accounts }) =>
        matchesScheduledFilter(item, { ...filter, kind: undefined }, accounts),
      );
    const rollupBase = rollupPairs.map((p) => p.item);
    const items = rollupPairs
      .filter(({ item, accounts }) =>
        matchesScheduledFilter(item, filter, accounts),
      )
      .map((p) => p.item);

    // From the ROLLUP BASE, not from the kind-filtered list.
    //
    // A rollup total is a statement about the window, and a caller narrowing the
    // LIST to deposits has not said the bills stopped existing. Taken from
    // `items`, `kind: "deposit"` made `bills` empty and published
    // `totalUpcomingBills: 0` with `amountsComplete: true` -- a confident "no
    // bills are coming" over a window holding a 1,200 bill. That is the same
    // defect the `unclassified` line below already guards against, and the
    // previous pass fixed only that half of it: the unknown bucket was moved off
    // the filtered list while these two were left on it (issue #1247, round 4).
    const bills = rollupBase.filter((i) => i.kind === "bill");
    const deposits = rollupBase.filter((i) => i.kind === "deposit");
    // An occurrence whose direction is not derivable could belong to EITHER
    // bucket, so it withholds both totals rather than being quietly left out of
    // both -- its amount is null, which is what `totalConvertedInto` withholds
    // on. It stays out of the two item lists, because a list of bills that
    // includes something that might be a deposit is a worse answer than a named
    // unknown (issue #1247 re-audit).
    const unclassified = rollupBase.filter((i) => i.kind === "unknown");
    // A bucket's total exists only when every item in it resolved AND every one
    // of them converted into the currency the total is reported in; the partial
    // sum travels in its own explicitly-named field so nothing reads it as a
    // total. Each bucket otherwise answers for itself -- an unknown deposit does
    // not make the bills total unknowable.
    //
    // An item's `currency` is its SETTLEMENT currency, which for an investment
    // schedule is neither the brokerage account's nor the reader's: summing the
    // raw numbers published a 1,350 CAD occurrence beside a 500 USD bill as a
    // confident `1850` under one label, which is the exact figure both tool
    // descriptions promise cannot appear (issue #1247 re-audit).
    const totalsCurrency = await resolveUserDefaultCurrency(
      this.dataSource,
      userId,
    );
    // One cache across BOTH buckets: an unclassified occurrence is in each of
    // them, so a per-bucket cache would ask for its pair twice.
    const rateFor = memoizedRateResolver(
      this.exchangeRateService,
      totalsCurrency,
      today,
    );
    // Nothing to total reads no places: an empty bucket is zero at any of them.
    const totalsDecimals =
      rollupBase.length === 0
        ? undefined
        : moneyDecimalsForCode(
            await withScopedDb(this.dataSource, (m) =>
              loadCurrencyPlacesForRead(m, [totalsCurrency]),
            ),
            totalsCurrency,
          );
    const billsTotal = await convertingTotal(
      [...bills, ...unclassified],
      totalsCurrency,
      rateFor,
      (a) => Math.abs(a),
      totalsDecimals,
    );
    const depositsTotal = await convertingTotal(
      [...deposits, ...unclassified],
      totalsCurrency,
      rateFor,
      undefined,
      totalsDecimals,
    );
    const missingRatePairs = [
      ...new Set([...billsTotal.missingPairs, ...depositsTotal.missingPairs]),
    ].sort();
    // Named from the rollup base, which is what the totals now cover: an item
    // the kind filter removed from the LIST still makes a total incomplete, so
    // the caller has to be told which item it was. Reading `items` here named
    // only the ones that survived the filter, so an unpriceable bill under
    // `kind: "deposit"` went unmentioned while making the bills total unknown.
    const unknownAmountItems = [
      ...new Set(
        rollupBase.filter((i) => !i.amountComplete).map((i) => i.name),
      ),
    ];

    return {
      daysWindow: days,
      itemCount: items.length,
      overdueCount: items.filter((i) => i.daysUntilDue < 0).length,
      totalUpcomingBills: billsTotal.total,
      totalUpcomingDeposits: depositsTotal.total,
      totalsCurrency,
      ...(billsTotal.total === null
        ? { knownUpcomingBillsSubtotal: billsTotal.knownSubtotal }
        : {}),
      ...(depositsTotal.total === null
        ? { knownUpcomingDepositsSubtotal: depositsTotal.knownSubtotal }
        : {}),
      // A withheld total has two causes and the reader needs to know which:
      // an item whose own amount could not be worked out (named here) and an
      // item in a currency with no rate into the reporting one (named below).
      // Reporting the second as the first sends the reader to the schedule
      // instead of to the rate.
      amountsComplete:
        unknownAmountItems.length === 0 && missingRatePairs.length === 0,
      ...(unknownAmountItems.length > 0 ? { unknownAmountItems } : {}),
      ...(missingRatePairs.length > 0 ? { missingRatePairs } : {}),
      items,
    };
  }

  /**
   * The occurrences due through `through`, priced at what each would post today
   * (issue #1247).
   *
   * This is what a client renders a bills calendar, list or export from. It
   * exists because the browser cannot answer the question: expanding the
   * recurrence client-side gives you dates but no per-occurrence amount, so the
   * Upcoming Bills report applied one schedule-level figure to every projected
   * occurrence and exported it -- wrong for every occurrence the user had
   * re-priced, and wrong by the FX drift for an investment schedule.
   *
   * `accountId` / `transferAccountId` / `isTransfer` travel with each occurrence
   * so the delegate filter and the transfer mask can do their work on this
   * payload exactly as they do on a schedule list.
   */
  async findEffectiveOccurrences(
    userId: string,
    options: {
      through: string;
      maxPerSchedule?: number;
      /**
       * The accounts an acting delegate may READ: an occurrence on another
       * account is left out, or narrowed to its transfer lines that pay a
       * readable one. Absent for the owner.
       */
      delegateReadable?: ReadonlySet<string>;
    },
  ): Promise<ScheduledOccurrenceReadModel[]> {
    const occurrences = await this.occurrences.findOccurrences(userId, {
      through: options.through,
      maxOccurrences: options.maxPerSchedule ?? 100,
    });
    const readable = options.delegateReadable;
    return occurrences.flatMap((occurrence) => {
      const model = this.occurrenceReadModel(occurrence);
      if (
        !readable ||
        delegateReadsWholeSchedule(occurrence.schedule, readable)
      ) {
        return [model];
      }
      const amount = delegateOccurrenceAmount(occurrence, readable);
      if (amount === undefined) return [];
      return [
        {
          ...model,
          amount,
          amountComplete: amount !== null,
          directionAmount: amount,
          currencyCode: occurrence.schedule.currencyCode,
          estimated: false,
        },
      ];
    });
  }

  private occurrenceReadModel(
    occurrence: ResolvedScheduledOccurrence,
  ): ScheduledOccurrenceReadModel {
    return {
      scheduledTransactionId: occurrence.scheduledTransactionId,
      originalDate: occurrence.originalDate,
      dueDate: occurrence.dueDate,
      amount: occurrence.amount,
      amountComplete: occurrence.complete,
      directionAmount: occurrence.directionAmount,
      currencyCode: occurrence.currencyCode,
      overrideId: occurrence.overrideId,
      moved: occurrence.moved,
      estimated: occurrence.estimated,
      autoPosts: occurrence.autoPosts,
      accountId: occurrence.schedule.accountId,
      transferAccountId: occurrence.schedule.transferAccountId ?? null,
      isTransfer: !!occurrence.schedule.isTransfer,
    };
  }

  async update(
    userId: string,
    id: string,
    updateDto: UpdateScheduledTransactionDto,
    options: ScheduleUpdateOptions = {},
  ): Promise<ScheduledTransaction> {
    const updated = await this.updateWithoutHistory(
      userId,
      id,
      updateDto,
      options,
    );
    this.recordUpdated(userId, updated);
    return updated.after;
  }

  /**
   * Record the "update" history entry of a schedule. A caller that updates one
   * inside its own transaction uses `updateWithoutHistory` and calls this after
   * that transaction commits, as `recordCreated` says of a create.
   */
  recordUpdated(userId: string, { before, after }: UpdatedSchedule): void {
    this.actionHistoryService.record(userId, {
      entityType: "scheduled_transaction",
      entityId: after.id,
      action: "update",
      beforeData: before,
      afterData: { ...after },
      description: `Updated scheduled transaction "${after.name}"`,
      descriptionKey: "updatedScheduledTransaction",
      descriptionParams: { name: after.name },
    });
  }

  async updateWithoutHistory(
    userId: string,
    id: string,
    updateDto: UpdateScheduledTransactionDto,
    options: ScheduleUpdateOptions = {},
  ): Promise<UpdatedSchedule> {
    const scheduled = await this.findOne(userId, id);
    const beforeData = { ...scheduled };

    const effectiveIsInvestment =
      updateDto.isInvestment !== undefined
        ? updateDto.isInvestment
        : scheduled.isInvestment;
    const effectiveIsTransfer =
      updateDto.isTransfer !== undefined
        ? updateDto.isTransfer
        : scheduled.isTransfer;
    if (effectiveIsInvestment && effectiveIsTransfer) {
      throw new BadRequestException(
        tr(
          "errors.scheduled.notTransferAndInvestment",
          "A scheduled transaction cannot be both a transfer and an investment",
        ),
      );
    }

    // Always the account's own currency, never the schedule's stored one: a
    // legacy schedule whose stored currency is stale is re-derived instead of
    // refused.
    const accountCurrencyCode = (
      await this.accountsService.findOne(
        userId,
        updateDto.accountId || scheduled.accountId,
      )
    ).currencyCode;

    // The pair the row will hold, not the pair the request names: a PATCH of
    // only the account, or only the destination, completes the other half from
    // the stored row. Judged only when this request moves the pair by value, so
    // a row already stored as one account to itself stays editable (paused,
    // renamed) until the pair is touched; a destination stored while the row was
    // no transfer is owner-checked when it goes live, and one the request names
    // is owner-checked even when unchanged.
    if (effectiveIsTransfer) {
      const pairAccountId = updateDto.accountId || scheduled.accountId;
      const mergedTransferAccountId =
        updateDto.transferAccountId !== undefined
          ? updateDto.transferAccountId || null
          : (scheduled.transferAccountId ?? null);
      const pairMoved =
        pairAccountId !== scheduled.accountId ||
        mergedTransferAccountId !== (scheduled.transferAccountId ?? null) ||
        !!effectiveIsTransfer !== !!scheduled.isTransfer;
      // Owner-checked whenever the request names a destination (a form's
      // unchanged resend too) or moves the pair.
      if (
        mergedTransferAccountId &&
        (pairMoved || updateDto.transferAccountId)
      ) {
        await this.accountsService.findOne(userId, mergedTransferAccountId);
      }
      if (pairMoved && mergedTransferAccountId) {
        assertDistinctTransferAccounts(pairAccountId, mergedTransferAccountId);
      }
    }

    if (effectiveIsInvestment) {
      const accountId = updateDto.accountId || scheduled.accountId;
      const account = await this.accountsService.findOne(userId, accountId);
      if (account.accountSubType !== AccountSubType.INVESTMENT_BROKERAGE) {
        throw new BadRequestException(
          tr(
            "errors.scheduled.requiresBrokerageAccount",
            "Scheduled investment transactions require a brokerage account",
          ),
        );
      }
      // Validate the values that will actually be written. `suppliedOrStored`
      // keeps an explicit null distinct from an omitted key, so a
      // `{ investmentTotalAmount: null }` PATCH is validated as null (and
      // rejected for an amount-only action) rather than passing against the
      // stored value and then persisting the null (issue #1154 review).
      const merged = {
        investmentAction: suppliedOrStored(
          updateDto.investmentAction as InvestmentAction | null | undefined,
          scheduled.investmentAction as InvestmentAction | null,
        ),
        investmentSecurityId: suppliedOrStored(
          updateDto.investmentSecurityId as string | null | undefined,
          scheduled.investmentSecurityId,
        ),
        investmentQuantity: suppliedOrStored(
          updateDto.investmentQuantity as number | null | undefined,
          scheduled.investmentQuantity,
        ),
        investmentPrice: suppliedOrStored(
          updateDto.investmentPrice as number | null | undefined,
          scheduled.investmentPrice,
        ),
        investmentTotalAmount: suppliedOrStored(
          updateDto.investmentTotalAmount as number | null | undefined,
          scheduled.investmentTotalAmount,
        ),
        investmentExchangeRate: suppliedOrStored(
          updateDto.investmentExchangeRate as number | null | undefined,
          scheduled.investmentExchangeRate,
        ),
      };
      this.validateInvestmentFields(merged);
      await this.assertBondSeriesNameable(userId, merged);
      // Only validate a funding account that will actually be used: a stale one
      // on a non-BUY/SELL action is cleared below, so it need not resolve.
      const effectiveFundingAccountId = suppliedOrStored(
        updateDto.investmentFundingAccountId as string | null | undefined,
        scheduled.investmentFundingAccountId,
      );
      if (
        merged.investmentAction &&
        FUNDING_ACCOUNT_ACTIONS.has(merged.investmentAction) &&
        effectiveFundingAccountId
      ) {
        await this.accountsService.findOne(userId, effectiveFundingAccountId);
      }
    }

    const {
      splits,
      isTransfer,
      transferAccountId,
      isInvestment,
      ...updateData
    } = updateDto;

    const fieldsToUpdate: Record<string, any> = {};
    // Set when switching to transfer/investment mode, which clears any splits.
    let clearSplitsForModeSwitch = false;

    if (updateData.accountId !== undefined)
      fieldsToUpdate.accountId = updateData.accountId;
    if (updateData.name !== undefined) fieldsToUpdate.name = updateData.name;
    if (updateData.payeeId !== undefined)
      fieldsToUpdate.payeeId = updateData.payeeId || null;
    if (updateData.payeeName !== undefined)
      fieldsToUpdate.payeeName = updateData.payeeName || null;
    // Fitted to the kind the schedule will have, under the lock below.
    if (updateData.categoryId !== undefined)
      fieldsToUpdate.categoryId = updateData.categoryId || null;
    if (updateData.amount !== undefined)
      fieldsToUpdate.amount = updateData.amount;
    // The currency is the (new) account's, never the request's: refuse a
    // mismatch and re-derive it when the account changes.
    // A code equal to the stored one is a form's echo, not a request.
    const suppliedCurrencyCode =
      updateData.currencyCode === scheduled.currencyCode
        ? undefined
        : updateData.currencyCode;
    const derivedCurrencyCode = assertTransactionCurrencyMatchesAccount(
      suppliedCurrencyCode,
      accountCurrencyCode,
    );
    if (
      suppliedCurrencyCode !== undefined ||
      derivedCurrencyCode !== scheduled.currencyCode
    )
      fieldsToUpdate.currencyCode = derivedCurrencyCode;

    // Foreign-currency entry. Only a plain schedule can carry one, so switching
    // an existing foreign-currency schedule to split/transfer/investment clears
    // the trio rather than leaving an amount nothing re-derives.
    const effectiveIsSplit =
      splits !== undefined
        ? Array.isArray(splits) && splits.length > 0 && !effectiveIsTransfer
        : scheduled.isSplit;
    const fxKind = {
      isSplit: effectiveIsSplit,
      isTransfer: effectiveIsTransfer,
      isInvestment: effectiveIsInvestment,
    };

    if (effectiveIsSplit || effectiveIsTransfer || effectiveIsInvestment) {
      // Throws when the payload actually supplied a foreign entry.
      this.resolveScheduleFx(updateData, accountCurrencyCode, fxKind);
      if (scheduled.originalCurrencyCode) {
        fieldsToUpdate.originalAmount = null;
        fieldsToUpdate.originalCurrencyCode = null;
        fieldsToUpdate.exchangeRate = 1;
      }
    } else if (
      updateData.originalAmount !== undefined ||
      updateData.originalCurrencyCode !== undefined ||
      updateData.exchangeRate !== undefined
    ) {
      const fx = this.resolveScheduleFx(
        {
          amount: updateData.amount ?? Number(scheduled.amount),
          originalAmount:
            updateData.originalAmount !== undefined
              ? updateData.originalAmount
              : scheduled.originalAmount,
          originalCurrencyCode:
            updateData.originalCurrencyCode !== undefined
              ? updateData.originalCurrencyCode
              : scheduled.originalCurrencyCode,
          // A plain schedule carries the column's default 1, not a rate: a
          // foreign entry added to it names its own or is refused, as a
          // transaction's update does (issue #2358).
          exchangeRate:
            updateData.exchangeRate !== undefined
              ? updateData.exchangeRate
              : scheduled.originalCurrencyCode != null
                ? scheduled.exchangeRate
                : undefined,
        },
        accountCurrencyCode,
        fxKind,
      );
      fieldsToUpdate.originalAmount = fx.originalAmount;
      fieldsToUpdate.originalCurrencyCode = fx.originalCurrencyCode;
      fieldsToUpdate.exchangeRate = fx.exchangeRate;
    }
    if (updateData.description !== undefined)
      fieldsToUpdate.description = updateData.description || null;
    if (updateData.referenceNumber !== undefined)
      fieldsToUpdate.referenceNumber = updateData.referenceNumber || null;
    if (updateData.paymentWebsite !== undefined)
      fieldsToUpdate.paymentWebsite =
        normalizeWebsite(updateData.paymentWebsite) ?? null;
    if (updateData.frequency !== undefined)
      fieldsToUpdate.frequency = updateData.frequency;
    if (updateData.nextDueDate !== undefined)
      fieldsToUpdate.nextDueDate = updateData.nextDueDate;
    if (updateData.startDate !== undefined)
      fieldsToUpdate.startDate = updateData.startDate;
    if (updateData.endDate !== undefined)
      fieldsToUpdate.endDate = updateData.endDate || null;
    if (updateData.occurrencesRemaining !== undefined)
      fieldsToUpdate.occurrencesRemaining =
        updateData.occurrencesRemaining ?? null;
    if (updateData.isActive !== undefined)
      fieldsToUpdate.isActive = updateData.isActive;
    if (updateData.autoPost !== undefined)
      fieldsToUpdate.autoPost = updateData.autoPost;
    if (updateData.reminderDaysBefore !== undefined)
      fieldsToUpdate.reminderDaysBefore = updateData.reminderDaysBefore;
    if (updateData.tagIds !== undefined)
      fieldsToUpdate.tagIds = updateData.tagIds;

    // Custom recurrence (docs/specs/custom-recurrence.md section 5), decided
    // here against the row read before the lock so a refused rule refuses
    // early and the estimate below reads the snapped due date, then decided
    // again against the locked row before anything is written.
    Object.assign(
      fieldsToUpdate,
      resolvePatternUpdate(updateData, scheduled).fields,
    );
    const preLockNextDueDate = ensureYMD(
      (fieldsToUpdate.nextDueDate as string | undefined) ??
        scheduled.nextDueDate,
    );

    // The estimate flag (issue #2096). Asked for explicitly, an unpriceable
    // shape is refused; carried over from the stored row, a switch to a split
    // or an investment drops it -- as that switch drops the foreign-currency
    // trio -- while a foreign-currency amount is estimated in the biller's
    // currency (issue #2458); turning auto-post on, this request
    // clearing the payee or category, or a switch between a transfer and a
    // transaction without the new kind's basis, is refused. A payee or
    // category that went away on its own (a deleted category is SET NULL)
    // leaves the schedule editable, estimated with status no-basis. A
    // transfer's basis is its two accounts (issue #2164).
    const effectiveAccountId = updateData.accountId || scheduled.accountId;
    const effectiveTransferAccountId = effectiveIsTransfer
      ? transferAccountId !== undefined
        ? transferAccountId || null
        : (scheduled.transferAccountId ?? null)
      : null;
    const kindChanged = !!effectiveIsTransfer !== !!scheduled.isTransfer;
    const estimateShape = {
      isSplit: effectiveIsSplit,
      isTransfer: !!effectiveIsTransfer,
      isInvestment: !!effectiveIsInvestment,
      autoPost: updateData.autoPost ?? scheduled.autoPost,
      payeeId:
        fieldsToUpdate.payeeId !== undefined
          ? (fieldsToUpdate.payeeId as string | null)
          : scheduled.payeeId,
      categoryId: effectiveIsInvestment
        ? null
        : fieldsToUpdate.categoryId !== undefined
          ? (fieldsToUpdate.categoryId as string | null)
          : scheduled.categoryId,
      transferAccountId: effectiveTransferAccountId,
    };
    let effectiveEstimated =
      updateData.amountIsEstimated ?? scheduled.amountIsEstimated ?? false;
    if (updateData.amountIsEstimated === true) {
      this.assertEstimatable(estimateShape);
    } else if (effectiveEstimated) {
      if (estimateShape.isSplit || estimateShape.isInvestment) {
        effectiveEstimated = false;
      } else {
        // Only this request's own clearing of the basis is refused.
        const clearsBasis =
          kindChanged ||
          (fieldsToUpdate.payeeId !== undefined && !estimateShape.payeeId) ||
          (fieldsToUpdate.categoryId !== undefined &&
            !estimateShape.categoryId) ||
          (estimateShape.isTransfer &&
            transferAccountId !== undefined &&
            !effectiveTransferAccountId);
        this.assertEstimatable(estimateShape, { requireBasis: clearsBasis });
      }
    }
    if (effectiveEstimated !== (scheduled.amountIsEstimated ?? false)) {
      fieldsToUpdate.amountIsEstimated = effectiveEstimated;
    }
    // A foreign-currency bill's estimate is in its entry currency (issue
    // #2458) and its conversion applies the paying account's FX fee, so a
    // change of either moves the snapshot. Neither is what the history is
    // matched on, so a delegate may make it.
    const effectiveOriginalCurrencyCode =
      fieldsToUpdate.originalCurrencyCode !== undefined
        ? (fieldsToUpdate.originalCurrencyCode as string | null)
        : (scheduled.originalCurrencyCode ?? null);
    const entryConversionChanged =
      effectiveOriginalCurrencyCode !==
        (scheduled.originalCurrencyCode ?? null) ||
      (effectiveOriginalCurrencyCode !== null &&
        effectiveAccountId !== scheduled.accountId);
    const basisChanged =
      kindChanged ||
      accountCurrencyCode !== scheduled.currencyCode ||
      (estimateShape.isTransfer
        ? effectiveAccountId !== scheduled.accountId ||
          effectiveTransferAccountId !== (scheduled.transferAccountId ?? null)
        : estimateShape.payeeId !== scheduled.payeeId ||
          estimateShape.categoryId !== scheduled.categoryId);
    if (effectiveEstimated && options.actorIsDelegate && basisChanged) {
      throw new ForbiddenException(
        tr(
          "errors.scheduled.estimateBasisOwnerOnly",
          "Only the owner can change what an estimated bill is matched on: its payee and category, or a transfer's accounts",
        ),
      );
    }
    // The history is read only when the snapshot can move: the estimate was
    // just turned on, or its basis or next due date changed. A rename or a
    // pause leaves it as it is.
    // A transfer's frequency decides whether a card's statement cycle raises
    // it (issue #2164), so a change of it moves the snapshot as well.
    const snapshotMayMove =
      fieldsToUpdate.amountIsEstimated === true ||
      basisChanged ||
      entryConversionChanged ||
      (estimateShape.isTransfer &&
        fieldsToUpdate.frequency !== undefined &&
        fieldsToUpdate.frequency !== scheduled.frequency) ||
      (fieldsToUpdate.nextDueDate !== undefined &&
        ensureYMD(fieldsToUpdate.nextDueDate as string) !==
          ensureYMD(scheduled.nextDueDate));
    if (effectiveEstimated && !snapshotMayMove) {
      // A form resends the amount it loaded: not a change. A foreign-currency
      // bill's biller-currency figure and rate are the same snapshot.
      delete fieldsToUpdate.amount;
      if (effectiveOriginalCurrencyCode !== null) {
        delete fieldsToUpdate.originalAmount;
        delete fieldsToUpdate.exchangeRate;
      }
    }
    if (effectiveEstimated && snapshotMayMove) {
      const snapshotDueDate =
        (fieldsToUpdate.nextDueDate as string | undefined) ??
        ensureYMD(scheduled.nextDueDate);
      const snapshot = await this.estimatedSnapshot(
        userId,
        estimateBasisOf({
          payeeId: estimateShape.payeeId,
          categoryId: estimateShape.categoryId,
          currencyCode: accountCurrencyCode,
          accountId: effectiveAccountId,
          isTransfer: estimateShape.isTransfer,
          transferAccountId: effectiveTransferAccountId,
          frequency:
            (fieldsToUpdate.frequency as FrequencyType | undefined) ??
            scheduled.frequency,
          nextDueDate: snapshotDueDate,
          originalCurrencyCode: effectiveOriginalCurrencyCode,
        }),
        snapshotDueDate,
      );
      // A form resends the amount it loaded; only a different estimate is a
      // change worth writing.
      if (
        snapshot !== null &&
        !sameNullableNumber(snapshot.amount, Number(scheduled.amount))
      ) {
        fieldsToUpdate.amount = snapshot.amount;
      } else if (snapshot !== null) {
        delete fieldsToUpdate.amount;
      }
      // A foreign-currency bill stores its biller-currency estimate and the
      // rate it was converted at beside it (issue #2458).
      if (snapshot !== null && snapshot.originalAmount !== null) {
        fieldsToUpdate.originalAmount = snapshot.originalAmount;
        fieldsToUpdate.exchangeRate = snapshot.exchangeRate ?? undefined;
      }
    }

    if (isTransfer !== undefined) {
      fieldsToUpdate.isTransfer = isTransfer;
      if (isTransfer) {
        fieldsToUpdate.isSplit = false;
        // Keep categoryId: a transfer may carry an optional category (#743). It
        // is controlled by updateData.categoryId above, not cleared here.
        fieldsToUpdate.isInvestment = false;
        fieldsToUpdate.investmentAction = null;
        fieldsToUpdate.investmentSecurityId = null;
        fieldsToUpdate.investmentFundingAccountId = null;
        fieldsToUpdate.investmentQuantity = null;
        fieldsToUpdate.investmentPrice = null;
        fieldsToUpdate.investmentCommission = null;
        fieldsToUpdate.investmentIncomeCategoryId = null;
        fieldsToUpdate.investmentTotalAmount = null;
        fieldsToUpdate.investmentExchangeRate = null;
        // The rate's currency pair travels with the rate (issue #1167).
        fieldsToUpdate.investmentExchangeRateFromCurrency = null;
        fieldsToUpdate.investmentExchangeRateToCurrency = null;
        clearSplitsForModeSwitch = true;
      }
    }
    if (transferAccountId !== undefined) {
      fieldsToUpdate.transferAccountId = transferAccountId || null;
    }

    if (isInvestment !== undefined) {
      fieldsToUpdate.isInvestment = isInvestment;
      if (isInvestment) {
        fieldsToUpdate.isSplit = false;
        fieldsToUpdate.isTransfer = false;
        fieldsToUpdate.categoryId = null;
        fieldsToUpdate.transferAccountId = null;
        clearSplitsForModeSwitch = true;
      } else {
        fieldsToUpdate.investmentAction = null;
        fieldsToUpdate.investmentSecurityId = null;
        fieldsToUpdate.investmentFundingAccountId = null;
        fieldsToUpdate.investmentQuantity = null;
        fieldsToUpdate.investmentPrice = null;
        fieldsToUpdate.investmentCommission = null;
        fieldsToUpdate.investmentIncomeCategoryId = null;
        fieldsToUpdate.investmentTotalAmount = null;
        fieldsToUpdate.investmentExchangeRate = null;
        // The rate's currency pair travels with the rate (issue #1167).
        fieldsToUpdate.investmentExchangeRateFromCurrency = null;
        fieldsToUpdate.investmentExchangeRateToCurrency = null;
      }
    }
    if (effectiveIsInvestment) {
      if (updateData.investmentAction !== undefined)
        fieldsToUpdate.investmentAction = updateData.investmentAction;
      if (updateData.investmentSecurityId !== undefined)
        fieldsToUpdate.investmentSecurityId =
          updateData.investmentSecurityId || null;
      if (updateData.investmentFundingAccountId !== undefined)
        fieldsToUpdate.investmentFundingAccountId =
          updateData.investmentFundingAccountId || null;
      if (updateData.investmentQuantity !== undefined)
        fieldsToUpdate.investmentQuantity =
          updateData.investmentQuantity ?? null;
      if (updateData.investmentPrice !== undefined)
        fieldsToUpdate.investmentPrice = updateData.investmentPrice ?? null;
      // `investmentCommission` is the sum of the template lines and is written
      // with them (`writeScheduledInvestmentCharges`), inside the transaction
      // below.
      if (updateData.investmentTotalAmount !== undefined)
        fieldsToUpdate.investmentTotalAmount =
          updateData.investmentTotalAmount ?? null;
      if (updateData.investmentExchangeRate !== undefined)
        fieldsToUpdate.investmentExchangeRate =
          updateData.investmentExchangeRate ?? null;

      // Editing an investment away from BUY/SELL must drop any funding account
      // the row was carrying, even when the client omits the key rather than
      // sending an explicit null (issue #1154). The effective action is the one
      // being written, or the stored one when the edit leaves it untouched.
      const effectiveInvestmentAction = (updateData.investmentAction ??
        scheduled.investmentAction) as InvestmentAction | null;
      if (
        !effectiveInvestmentAction ||
        !FUNDING_ACCOUNT_ACTIONS.has(effectiveInvestmentAction)
      ) {
        fieldsToUpdate.investmentFundingAccountId = null;
      }

      // The same omit-doesn't-clear defect applies to the numeric fields the
      // issue calls out (issue #1154): switching action leaves quantity/price/
      // commission/total from the old action on the row. This is not a money
      // bug -- postInvestment reads only the fields its effective action uses --
      // but it leaves the row internally inconsistent, so clear each field the
      // effective action does not use. The clear is safe: validateInvestmentFields
      // (run above) guarantees the action's required field is present, and the
      // fields dropped here are exactly the ones postInvestment ignores for that
      // action, so no posted amount changes. Unlike investmentExchangeRate (see
      // postInvestment), none of these carries a value that is legitimate under
      // more than one action, so an action-keyed clear cannot over-clear.
      const usesQuantity =
        !!effectiveInvestmentAction &&
        (QUANTITY_PRICE_ACTIONS.has(effectiveInvestmentAction) ||
          QUANTITY_ONLY_ACTIONS.has(effectiveInvestmentAction));
      const usesPrice =
        !!effectiveInvestmentAction &&
        QUANTITY_PRICE_ACTIONS.has(effectiveInvestmentAction);
      const usesTotalAmount =
        !!effectiveInvestmentAction &&
        AMOUNT_ONLY_ACTIONS.has(effectiveInvestmentAction);
      if (!usesQuantity) fieldsToUpdate.investmentQuantity = null;
      // The commission is not cleared with the price: a distribution's charges
      // are its template lines too, and an action that takes none refuses to
      // keep them (spec 7.3) where the lines are resolved below.
      if (!usesPrice) fieldsToUpdate.investmentPrice = null;
      if (!usesTotalAmount) fieldsToUpdate.investmentTotalAmount = null;

      const actionChanged =
        updateData.investmentAction !== undefined &&
        updateData.investmentAction !== scheduled.investmentAction;

      // The scheduled UI has no security field for INTEREST, so switching to it
      // must not keep the previous action's security -- the cash-settlement
      // currency is derived from the security, so a stale one converts the
      // interest in the wrong currency (issue #1154 review). Clear it only on
      // the transition and only when the caller did not explicitly supply one,
      // leaving a deliberate API value for a future product decision.
      if (
        actionChanged &&
        effectiveInvestmentAction === InvestmentAction.INTEREST &&
        updateData.investmentSecurityId === undefined
      ) {
        fieldsToUpdate.investmentSecurityId = null;
      }

      // A stored exchange rate describes a settlement tuple (account + security
      // + cash destination), not just an action, and the column does not record
      // the currency pair it was resolved for. If any part of that tuple changes
      // and no replacement rate is supplied, force post-time re-resolution
      // rather than applying a rate for the old pair (issue #1154 review). This
      // is the value-difference guard the earlier deferral asked for -- a
      // presentation-only edit (e.g. the name) does not touch the tuple, so a
      // legitimate cross-currency dividend rate is preserved.
      const effectiveSecurityIdForFx =
        fieldsToUpdate.investmentSecurityId !== undefined
          ? (fieldsToUpdate.investmentSecurityId as string | null)
          : suppliedOrStored(
              updateData.investmentSecurityId as string | null | undefined,
              scheduled.investmentSecurityId,
            );
      const effectiveFundingForFx =
        effectiveInvestmentAction &&
        FUNDING_ACCOUNT_ACTIONS.has(effectiveInvestmentAction)
          ? suppliedOrStored(
              updateData.investmentFundingAccountId as
                string | null | undefined,
              scheduled.investmentFundingAccountId,
            )
          : null;
      const storedFundingForFx =
        scheduled.investmentAction &&
        FUNDING_ACCOUNT_ACTIONS.has(
          scheduled.investmentAction as InvestmentAction,
        )
          ? scheduled.investmentFundingAccountId
          : null;
      const settlementBasisChanged =
        (updateData.accountId !== undefined &&
          updateData.accountId !== scheduled.accountId) ||
        effectiveSecurityIdForFx !== scheduled.investmentSecurityId ||
        effectiveFundingForFx !== storedFundingForFx;
      if (
        settlementBasisChanged &&
        updateData.investmentExchangeRate === undefined
      ) {
        fieldsToUpdate.investmentExchangeRate = null;
      }

      // Keep the rate's currency-pair provenance in lockstep with the rate
      // itself (issue #1167), and stamp a *fresh* pair only for a *fresh* rate.
      // The scheduled form resends the stored scalar on every save, so a field
      // being present is not the same as its value changing -- restamping the
      // current pair onto an unchanged scalar would relabel a since-stale rate
      // as belonging to the new pair and destroy the evidence that made it
      // detectable as stale (issue #1167 review). So:
      //   - rate cleared  -> clear the pair;
      //   - rate unchanged -> preserve the stored pair (a since-changed currency
      //     is then still caught at posting, because the old pair no longer
      //     matches the current one);
      //   - rate genuinely changed -> it was just resolved for the current pair,
      //     so record the current pair.
      if (fieldsToUpdate.investmentExchangeRate !== undefined) {
        const writtenRate = fieldsToUpdate.investmentExchangeRate as
          number | null;
        const rateUnchanged =
          writtenRate !== null &&
          scheduled.investmentExchangeRate !== null &&
          scheduled.investmentExchangeRate !== undefined &&
          Number(writtenRate) === Number(scheduled.investmentExchangeRate);
        if (writtenRate === null) {
          fieldsToUpdate.investmentExchangeRateFromCurrency = null;
          fieldsToUpdate.investmentExchangeRateToCurrency = null;
        } else if (rateUnchanged && !updateDto.investmentExchangeRateExplicit) {
          fieldsToUpdate.investmentExchangeRateFromCurrency =
            scheduled.investmentExchangeRateFromCurrency ?? null;
          fieldsToUpdate.investmentExchangeRateToCurrency =
            scheduled.investmentExchangeRateToCurrency ?? null;
        } else {
          // A genuinely changed rate, or one the user explicitly re-entered for
          // the current pair (`investmentExchangeRateExplicit`, R11-F1) even when
          // its value equals the stored one, was just resolved for the current
          // pair -- so record the current pair.
          const provenance =
            await this.effectiveAmounts.resolveInvestmentRateProvenance(
              userId,
              writtenRate,
              {
                accountId: updateData.accountId ?? scheduled.accountId,
                fundingAccountId: effectiveFundingForFx,
                securityId: effectiveSecurityIdForFx,
              },
            );
          fieldsToUpdate.investmentExchangeRateFromCurrency = provenance.from;
          fieldsToUpdate.investmentExchangeRateToCurrency = provenance.to;
        }
      }
    }

    // Apply the split rewrite, any mode-switch split clearing, and the main
    // row update atomically so a partial failure cannot leave the row and its
    // splits in an inconsistent state.
    await withScopedDb(this.dataSource, async (m) => {
      // A category this write fits, or clears on a switch to an ordinary
      // schedule, is read under the shared category-owner lock, taken before
      // any row lock (`common/db/locks.ts`).
      if (
        updateData.categoryId ||
        isTransfer === false ||
        (Array.isArray(splits) && splits.some((split) => split.categoryId)) ||
        splitsNameInvestmentCategory(splits) ||
        (effectiveIsInvestment && namesInvestmentCategory(updateData))
      ) {
        await lockCategoryOwnerShared(m, userId);
      }
      // The effective action, validation and the action-dependent clears above
      // were derived from `scheduled`, read before this transaction. Re-read the
      // row under the lock and refuse if the mutation basis changed in between:
      // otherwise a concurrent action switch that committed first would be
      // overwritten by this request's stale derived clears (e.g. nulling the
      // quantity/price a concurrent BUY just set) (issue #1154 review).
      const current = await m.findOne(ScheduledTransaction, {
        where: { id, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!current) {
        throw new NotFoundException(
          tr(
            "errors.scheduled.notFound",
            `Scheduled transaction with ID ${id} not found`,
            { id },
          ),
        );
      }
      if (!sameScheduleMutationBasis(scheduled, current)) {
        throw new ConflictException(
          tr(
            "errors.scheduled.changedConcurrently",
            "The scheduled transaction changed during the operation. Reload it and retry.",
          ),
        );
      }
      // What the schedule posts, read under the row lock before this write
      // touches anything: whose write its automatic posting is follows a
      // change to it, never a pause, a date move or a resent form
      // (INV-RULE-001; schedule-posting-content.ts).
      // Skipped when the marker already names this editor's kind.
      const postingContentBefore =
        options.actorIsDelegate !== undefined &&
        current.writtenByDelegate !== options.actorIsDelegate
          ? await readSchedulePostingContent(m, id)
          : null;
      // The edited occurrences the person chose to replace go first, so none
      // of the checks and rewrites below judges a row that is leaving.
      if (updateData.removeOverrideIds?.length) {
        await m.delete(ScheduledTransactionOverride, {
          id: In(updateData.removeOverrideIds),
          scheduledTransactionId: id,
        });
      }
      // Ownership of a payee or security this write stores; a value the row
      // already holds is not re-judged (forms resend it unchanged).
      const writtenPayeeId = fieldsToUpdate.payeeId as
        string | null | undefined;
      if (writtenPayeeId && writtenPayeeId !== current.payeeId) {
        await assertPayeeOwned(m, userId, writtenPayeeId);
      }
      const writtenSecurityId = fieldsToUpdate.investmentSecurityId as
        string | null | undefined;
      if (
        writtenSecurityId &&
        writtenSecurityId !== current.investmentSecurityId
      ) {
        await assertSecurityOwned(m, userId, writtenSecurityId);
      }

      // The pattern columns, decided again from the locked row: the read
      // before the lock may predate a concurrent switch to or from Custom, and
      // a pairing derived from it could write CUSTOM without a rule or a rule
      // beside another frequency. The request's own due date is the base the
      // snap starts from, never the pre-lock snap.
      const pattern = resolvePatternUpdate(updateData, current);
      delete fieldsToUpdate.customRecurrence;
      delete fieldsToUpdate.nextDueDate;
      if (updateData.nextDueDate !== undefined) {
        fieldsToUpdate.nextDueDate = updateData.nextDueDate;
      }
      Object.assign(fieldsToUpdate, pattern.fields);
      // An estimate priced for the pre-lock due date no longer describes the
      // write when the due date moved under it.
      if (
        effectiveEstimated &&
        snapshotMayMove &&
        ensureYMD(
          (fieldsToUpdate.nextDueDate as string | undefined) ??
            current.nextDueDate,
        ) !== preLockNextDueDate
      ) {
        throw new ConflictException(
          tr(
            "errors.scheduled.changedConcurrently",
            "The scheduled transaction changed during the operation. Reload it and retry.",
          ),
        );
      }

      // A loan payment or payroll bill keeps a fixed cadence: refused here,
      // under the row lock and before the first write. The split lines are the
      // ones the schedule will hold: the request's, none when a mode switch
      // clears them, else the stored ones.
      if (pattern.rule) {
        const lines = Array.isArray(splits)
          ? splits
          : clearSplitsForModeSwitch || !current.isSplit
            ? []
            : await m.find(ScheduledTransactionSplit, {
                where: { scheduledTransactionId: id },
              });
        await assertCustomFrequencyAllowed(m, userId, {
          id,
          splitTransferAccountIds: lines.map((line) => line.transferAccountId),
        });
      }

      // The amounts the schedule will hold, not the fields the request sent:
      // a schedule moved to an account in another currency carries its stored
      // amount, its stored split lines (when none are resent and none are
      // cleared) and its stored original amount there, so a -0.12345678 BTC
      // schedule moved into a USD account is refused like a typed amount.
      const movesAccount =
        updateData.accountId !== undefined &&
        updateData.accountId !== current.accountId;
      const storedLines =
        movesAccount &&
        current.isSplit &&
        splits === undefined &&
        !clearSplitsForModeSwitch
          ? await m.find(ScheduledTransactionSplit, {
              where: { scheduledTransactionId: id },
              order: { id: "ASC" },
            })
          : undefined;
      const moneyDecimals = await this.assertScheduleAmountsPrecision(
        m,
        accountCurrencyCode,
        {
          // The amount being written: the request's, or an estimated
          // schedule's snapshot (issue #2096), else the stored one.
          amount:
            fieldsToUpdate.amount !== undefined
              ? Number(fieldsToUpdate.amount)
              : Number(current.amount),
          originalAmount:
            fieldsToUpdate.originalAmount !== undefined
              ? fieldsToUpdate.originalAmount
              : updateData.originalAmount !== undefined
                ? updateData.originalAmount
                : current.originalAmount,
          originalCurrencyCode:
            fieldsToUpdate.originalCurrencyCode !== undefined
              ? fieldsToUpdate.originalCurrencyCode
              : (updateData.originalCurrencyCode ??
                current.originalCurrencyCode),
          splits: Array.isArray(splits)
            ? splits
            : storedLines?.map((line) => ({ amount: Number(line.amount) })),
        },
      );
      // The lines sum to the parent at the account currency's precision. A
      // pure check, refused here before the first write; it moved inside the
      // transaction to share the currency read above.
      if (splits !== undefined && Array.isArray(splits) && splits.length > 0) {
        this.validateSplits(
          splits,
          updateData.amount ?? scheduled.amount,
          moneyDecimals,
        );
      }

      // The category the schedule will hold fits what it will post
      // (INV-CATEGORY-001), decided on the locked row before the first write:
      // one the request names is the person's and fits; a Transfer category
      // the schedule kept while switching from a transfer to an ordinary
      // transaction is cleared in this same write, on the schedule and on
      // each override that can still post.
      const switchesToOrdinary =
        current.isTransfer === true && fieldsToUpdate.isTransfer === false;
      const willBeTransfer =
        (fieldsToUpdate.isTransfer as boolean | undefined) ??
        current.isTransfer === true;
      if (fieldsToUpdate.categoryId) {
        await fitCategory(
          m,
          userId,
          fieldsToUpdate.categoryId as string,
          willBeTransfer ? "transfer" : "category",
        );
      } else if (
        switchesToOrdinary &&
        fieldsToUpdate.categoryId === undefined &&
        current.categoryId
      ) {
        const held = await fitCategory(
          m,
          userId,
          current.categoryId,
          "transfer",
        );
        if (held && !categoryFits(held, "category")) {
          fieldsToUpdate.categoryId = null;
        }
      }
      // The new split lines fit theirs, before the first write below.
      if (Array.isArray(splits) && splits.length > 0) {
        await fitScheduledSplitCategories(m, userId, splits);
      }
      // The trade's template lines and income category, resolved against the
      // locked row and the action it will have, before the first write: a
      // request a manual entry would refuse is refused here too
      // (docs/specs/investment-charges.md 2.4, 7.2 and 7.3).
      const willBeInvestment =
        (fieldsToUpdate.isInvestment as boolean | undefined) ??
        current.isInvestment === true;
      const willHoldAction = willBeInvestment
        ? ((fieldsToUpdate.investmentAction as InvestmentAction | undefined) ??
          (current.investmentAction as InvestmentAction | null))
        : null;
      const heldTrade = current.isInvestment === true;
      const investmentCharges = willHoldAction
        ? await resolveScheduledInvestmentCharges(m, userId, {
            action: willHoldAction,
            scheduledTransactionId: heldTrade ? id : null,
            storedCommission: heldTrade ? current.investmentCommission : 0,
            storedIncomeCategoryId: heldTrade
              ? current.investmentIncomeCategoryId
              : null,
            charges: updateData.investmentCharges,
            commission: updateData.investmentCommission,
            incomeCategoryId: updateData.investmentIncomeCategoryId,
          })
        : null;
      if (
        investmentCharges &&
        investmentCharges.incomeCategoryId !==
          (current.investmentIncomeCategoryId ?? null)
      ) {
        fieldsToUpdate.investmentIncomeCategoryId =
          investmentCharges.incomeCategoryId;
      }
      if (switchesToOrdinary) {
        await clearTransferCategoriesFromOverrides(m, userId, id);
      }

      if (splits !== undefined) {
        if (Array.isArray(splits) && splits.length > 0) {
          // Capture the existing splits' recorded pairs before deleting them, so
          // a resent-unchanged rate keeps its provenance rather than being
          // relabelled with the current pair (issue #1167 re-review). Correlated
          // by stable split id (F4) with a value-key fallback, so two splits for
          // one security cannot swap provenance when one's rate changes to the
          // other's old value.
          const oldSplits = await m.find(ScheduledTransactionSplit, {
            where: { scheduledTransactionId: id },
          });
          const oldProvenanceBySecurityId =
            this.buildSplitProvenanceSource(oldSplits);
          // The investment lines' templates go with their rows (the cascade),
          // so they are read first, for the lines that continue them.
          const oldTemplates = await loadScheduledSplitTemplates(
            m,
            userId,
            oldSplits,
          );
          await m.delete(ScheduledTransactionSplit, {
            scheduledTransactionId: id,
          });
          const newSplits = await this.createSplits(
            id,
            splits,
            m,
            userId,
            updateData.accountId ?? current.accountId,
            oldProvenanceBySecurityId,
            oldTemplates,
            await this.storedLineBrokerages(
              m,
              userId,
              current.accountId,
              oldSplits,
            ),
          );
          // The overrides that name the rewritten rows follow them, so an
          // occurrence keeps posting its line's template.
          const oldIds = new Set(oldSplits.map((split) => split.id));
          const renames = new Map<string, string>();
          for (const [index, split] of splits.entries()) {
            if (split.sourceSplitId && oldIds.has(split.sourceSplitId)) {
              renames.set(split.sourceSplitId, newSplits[index].id);
            }
          }
          await rekeyOverrideSplits(
            m,
            userId,
            id,
            renames,
            oldTemplates,
            await loadScheduledSplitTemplates(m, userId, newSplits),
          );
          await m.update(ScheduledTransaction, id, {
            isSplit: true,
            categoryId: null,
          });
        } else if (Array.isArray(splits) && splits.length === 0) {
          await m.delete(ScheduledTransactionSplit, {
            scheduledTransactionId: id,
          });
          await m.update(ScheduledTransaction, id, {
            isSplit: false,
          });
        }
      }

      // Moved to another account with its lines left as they are: a line that
      // names no brokerage follows the account's linked one, so the account
      // must have one, as when the lines are sent.
      if (
        current.isSplit &&
        splits === undefined &&
        !clearSplitsForModeSwitch &&
        updateData.accountId !== undefined &&
        updateData.accountId !== current.accountId
      ) {
        await this.resolveScheduledLineBrokerages(
          m,
          userId,
          updateData.accountId,
          (storedLines ?? []).map((line) =>
            line.kind === SplitKind.INVESTMENT && line.investmentAction
              ? {
                  action: line.investmentAction,
                  brokerageAccountId: line.investmentBrokerageAccountId,
                }
              : null,
          ),
          await this.storedLineBrokerages(
            m,
            userId,
            current.accountId,
            storedLines ?? [],
          ),
        );
      }

      // The pending overrides' own lines follow the same rule, whatever the
      // schedule's lines did: an occurrence nobody can post is refused here.
      // A schedule that becomes a transfer or an investment posts none of them.
      if (
        !willBeTransfer &&
        !willBeInvestment &&
        updateData.accountId !== undefined &&
        updateData.accountId !== current.accountId
      ) {
        await moveOverrideLineBrokerages(m, userId, id, {
          fromAccountId: current.accountId,
          toAccountId: updateData.accountId,
          nextDueDate: ensureYMD(
            (fieldsToUpdate.nextDueDate as string | undefined) ??
              current.nextDueDate,
          ),
        });
      }

      if (clearSplitsForModeSwitch) {
        await m.delete(ScheduledTransactionSplit, {
          scheduledTransactionId: id,
        });
      }

      if (investmentCharges) {
        await writeScheduledInvestmentCharges(
          m,
          userId,
          id,
          investmentCharges.plan,
        );
      } else if (heldTrade && !willBeInvestment) {
        // No longer a trade: its template lines go with the investment fields.
        await clearScheduledInvestmentCharges(m, userId, id);
      }

      if (Object.keys(fieldsToUpdate).length > 0) {
        await m.update(ScheduledTransaction, id, fieldsToUpdate);
      }

      // An override is keyed on its slot (`uq_sched_txn_overrides_occurrence`),
      // so one whose slot the new pattern no longer holds is reachable from no
      // surface: delete it with the change that orphaned it (section 5).
      if (pattern.patternChanged) {
        const held = await m.find(ScheduledTransactionOverride, {
          where: { scheduledTransactionId: id },
        });
        const orphans = orphanedOverrides(
          {
            frequency: pattern.frequency,
            nextDueDate: ensureYMD(
              (fieldsToUpdate.nextDueDate as string | undefined) ??
                current.nextDueDate,
            ),
            startDate: ensureYMD(
              (fieldsToUpdate.startDate as string | undefined) ??
                current.startDate,
            ),
            customRecurrence: pattern.rule,
            previousNextDueDate: ensureYMD(current.nextDueDate),
          },
          held,
        );
        if (orphans.length > 0) {
          await m.delete(ScheduledTransactionOverride, {
            id: In(orphans.map((o) => o.id)),
          });
        }
      }

      // A user edit of a loan payment schedule is a reconfiguration, so it has
      // to reach the durable copy on the account: the per-posting
      // recalculation grows the template back toward
      // payment_amount / extra_payment_amount, because the template itself
      // also carries transient clamps a previous pass wrote (a final payment,
      // an interest spike) and cannot say which of the two it holds (review
      // #1131).
      if (
        updateData.amount !== undefined ||
        splits !== undefined ||
        clearSplitsForModeSwitch
      ) {
        const loanAccount = await m.getRepository(Account).findOne({
          where: { scheduledTransactionId: id, userId },
        });
        if (loanAccount) {
          const accountUpdate: Partial<Account> = {};
          // A LINEAR or INTEREST_ONLY mortgage has no constant payment to
          // record (spec decision 11; the column's CHECK refuses one): the
          // edit stands for the template only, and the next advancement
          // reprices it to the method's installment.
          if (
            updateData.amount !== undefined &&
            !(
              loanAccount.accountType === AccountType.MORTGAGE &&
              !storesConstantPayment(mortgageTypeOf(loanAccount))
            )
          ) {
            accountUpdate.paymentAmount = Math.abs(Number(updateData.amount));
          }
          if (Array.isArray(splits)) {
            const extraSplit = splits.find(
              (s) =>
                s.transferAccountId === loanAccount.id &&
                s.memo?.toLowerCase().includes("extra"),
            );
            accountUpdate.extraPaymentAmount = extraSplit
              ? Math.abs(Number(extraSplit.amount))
              : 0;
          } else if (clearSplitsForModeSwitch) {
            accountUpdate.extraPaymentAmount = 0;
          }
          if (Object.keys(accountUpdate).length > 0) {
            await m
              .getRepository(Account)
              .update(loanAccount.id, accountUpdate);
          }
        }
      }

      // Whose write the schedule's automatic posting is (INV-RULE-001): this
      // editor's, only when this write changed what it posts. An acting
      // delegate's change marks it, the owner's own change clears it, and a
      // pause, a date move or an unchanged resend leaves it as it was.
      if (
        postingContentBefore !== null &&
        options.actorIsDelegate !== undefined &&
        (await readSchedulePostingContent(m, id)) !== postingContentBefore
      ) {
        await m.update(ScheduledTransaction, id, {
          writtenByDelegate: options.actorIsDelegate,
        });
      }
    });

    return { before: beforeData, after: await this.findOne(userId, id) };
  }

  async remove(userId: string, id: string): Promise<void> {
    void this.recordRemoved(
      userId,
      await this.removeWithoutHistory(userId, id),
    );
  }

  /**
   * Remove a schedule and return what it was, recording nothing. A caller that
   * removes one inside its own transaction calls this there (the nested
   * `withScopedDb` joins it) and `recordRemoved` after that transaction
   * commits, as `createWithoutHistory` / `recordCreated` do for a create.
   */
  async removeWithoutHistory(
    userId: string,
    id: string,
  ): Promise<DeletedSchedule> {
    const scheduled = await this.findOne(userId, id);
    const beforeData = { ...scheduled };
    // Lock, snapshot, unlink and delete in one transaction.
    const removedSchedule = await withScopedDb(this.dataSource, async (m) => {
      const repo = m.getRepository(ScheduledTransaction);
      const locked = await repo.findOne({
        where: { id, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!locked) {
        throw new NotFoundException(
          tr(
            "errors.scheduled.notFound",
            `Scheduled transaction with ID ${id} not found`,
            { id },
          ),
        );
      }
      // What the cascade takes and the unlink below clears, for the undo.
      const removed = await snapshotDeletedSchedule(m, id);
      // A loan's payment schedule: unlink it explicitly, not by ON DELETE SET NULL.
      await m.query(
        "UPDATE accounts SET scheduled_transaction_id = NULL WHERE user_id = $1 AND scheduled_transaction_id = $2",
        [userId, id],
      );
      await repo.remove(scheduled);
      return removed;
    });
    return { ...beforeData, removedSchedule };
  }

  /**
   * Record the "delete" history entry of a schedule `removeWithoutHistory`
   * removed. The returned promise settles once the entry is written (a failure
   * is logged, never thrown), so a caller recording a later entry can await it
   * to keep the undo order.
   */
  recordRemoved(userId: string, beforeData: DeletedSchedule): Promise<unknown> {
    return this.actionHistoryService.record(userId, {
      entityType: "scheduled_transaction",
      entityId: beforeData.id,
      action: "delete",
      beforeData,
      description: `Deleted scheduled transaction "${beforeData.name}"`,
      descriptionKey: "deletedScheduledTransaction",
      descriptionParams: { name: beforeData.name },
    });
  }

  /**
   * Skip the due occurrence. One transaction: lock the schedule and the
   * occurrence's override, refuse a stale `pin` or an exhausted schedule, then
   * advance. Every refusal comes before the first write (A26-S08-01).
   */
  async skip(
    userId: string,
    id: string,
    pin?: OccurrencePin,
  ): Promise<ScheduledTransaction> {
    await withScopedDb(this.dataSource, async (m) => {
      const current = await m.findOne(ScheduledTransaction, {
        where: { id, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!current) {
        throw new NotFoundException(
          tr(
            "errors.scheduled.notFound",
            `Scheduled transaction with ID ${id} not found`,
            { id },
          ),
        );
      }
      const nextDueDateStr = ensureYMD(current.nextDueDate);
      const override = await m
        .getRepository(ScheduledTransactionOverride)
        .findOne({
          where: { scheduledTransactionId: id, originalDate: nextDueDateStr },
          lock: { mode: "pessimistic_write" },
        });
      if (pin) {
        assertOccurrencePin(nextDueDateStr, override, pin);
      }
      assertScheduleHasOccurrence(current);

      if (current.frequency !== "ONCE") {
        // Step past this slot and every slot a settlement rule claimed at or
        // after it. A skip posts nothing, so `last_posted_date` stays.
        await advanceScheduleCursor(
          m,
          current,
          new Set([
            nextDueDateStr,
            ...(await claimedSlotsFrom(m, id, nextDueDateStr)),
          ]),
          { stampLastPosted: false },
        );
        return;
      }

      // ONCE has no successor. Exhaust it so even a manual post or skip
      // with the same date is refused by assertScheduleHasOccurrence.
      await m.getRepository(ScheduledTransactionOverride).delete({
        scheduledTransactionId: id,
        originalDate: nextDueDateStr,
      });
      await m
        .getRepository(ScheduledTransaction)
        .update(id, { isActive: false, occurrencesRemaining: 0 });
    });
    return this.findOne(userId, id);
  }

  /**
   * Work out the foreign amount, rate and account-currency total for one
   * posting of a foreign-currency schedule. Returns null for an ordinary
   * schedule, leaving the existing amount precedence untouched.
   *
   * Precedence, highest first:
   *   1. `postDto.amount`, else the occurrence override's amount -- both are
   *      account-currency totals. An override deliberately stays in the account
   *      currency (it means "this month the bank actually took $X"), which is
   *      also what every reader of `override.amount` already assumes: the bills
   *      list, the forecast, the budget and dashboard widgets. The fee is
   *      backed out and the rate derived from the base so the posted row still
   *      round-trips (originalAmount x exchangeRate ~ base). Zero foreign
   *      units leave the rate unknown, even when the total is also zero.
   *   2. `postDto.exchangeRate` -- an explicit rate for this posting.
   *   3. The stored rate for the posting date (`resolveFxRateOrNull`, which
   *      carry-forwards over weekends and backfills from the quote provider),
   *      at the ten places the row stores: the rate the post dialog previewed
   *      with, so the amount booked is the one it showed.
   *
   * The foreign amount comes from `postDto.originalAmount`, else an estimated
   * occurrence's biller-currency estimate (issue #2458), else the schedule's
   * own `originalAmount`.
   */
  private async resolveFxForPosting(
    scheduled: ScheduledTransaction,
    postDto: PostScheduledTransactionDto | undefined,
    context: {
      postDate: string;
      overrideAmount: number | null;
      /** The money precision of the schedule's (account) currency. */
      moneyDecimals: number;
      /**
       * An estimated occurrence's biller-currency estimate (issue #2458), the
       * foreign amount when the post sends none.
       */
      estimatedOriginalAmount?: number | null;
    },
  ): Promise<{
    originalAmount: number;
    exchangeRate: number | null;
    amount: number;
  } | null> {
    if (!scheduled.originalCurrencyCode || scheduled.originalAmount === null) {
      return null;
    }

    const originalAmount =
      postDto?.originalAmount !== undefined && postDto?.originalAmount !== null
        ? Number(postDto.originalAmount)
        : context.estimatedOriginalAmount !== null &&
            context.estimatedOriginalAmount !== undefined
          ? context.estimatedOriginalAmount
          : Number(scheduled.originalAmount);

    const fxFeePercent = scheduled.account?.fxFeePercent ?? null;

    // 1. An explicit account-currency total wins; derive the rate from it.
    const pinnedTotal =
      postDto?.amount !== undefined && postDto?.amount !== null
        ? Number(postDto.amount)
        : context.overrideAmount !== null
          ? Number(context.overrideAmount)
          : null;
    if (pinnedTotal !== null) {
      let base = pinnedTotal;
      if (fxFeePercent && fxFeePercent > 0) {
        // total = base - |base| x p; solve for base by its (matching) sign.
        const p = fxFeePercent / 100;
        base = roundMoney(
          pinnedTotal >= 0 ? pinnedTotal / (1 - p) : pinnedTotal / (1 + p),
          context.moneyDecimals,
        );
      }
      return {
        originalAmount,
        exchangeRate:
          originalAmount === 0 ? null : roundFxRate(base / originalAmount),
        amount: roundMoney(pinnedTotal, context.moneyDecimals),
      };
    }

    // 2/3. An explicit rate, else the rate that applied on the posting date.
    const rate =
      postDto?.exchangeRate !== undefined && postDto?.exchangeRate !== null
        ? Number(postDto.exchangeRate)
        : await resolveFxRateOrNull(
            this.exchangeRateService,
            scheduled.originalCurrencyCode,
            scheduled.currencyCode,
            context.postDate,
          );

    if (rate === null || !isFinite(rate) || rate <= 0) {
      throw new BadRequestException(
        tr(
          "errors.scheduled.fxRateUnavailable",
          `No exchange rate is available for ${scheduled.originalCurrencyCode} to ${scheduled.currencyCode} on ${context.postDate}. Enter the amount in ${scheduled.currencyCode} to post it.`,
          {
            from: scheduled.originalCurrencyCode,
            to: scheduled.currencyCode,
            date: context.postDate,
          },
        ),
      );
    }

    const converted = applyFxConversion(originalAmount, rate, fxFeePercent, {
      toDecimals: context.moneyDecimals,
    });
    return {
      originalAmount,
      exchangeRate: roundFxRate(rate),
      amount: converted.amount,
    };
  }

  /**
   * Refuse a posting's inline amounts with more places than their currency
   * carries: `amount` and each split line in the schedule's currency,
   * `originalAmount` in the schedule's entry currency. `places` is the posting's
   * one read of the currencies involved.
   */
  private assertPostAmountsPrecision(
    postDto: PostScheduledTransactionDto | undefined,
    scheduled: ScheduledTransaction,
    places: ReadonlyMap<string, number>,
  ): void {
    if (!postDto) return;
    if (postDto.amount !== undefined && postDto.amount !== null) {
      assertAmountPrecision(
        postDto.amount,
        precisionCurrencyFor(places, scheduled.currencyCode),
        "amount",
      );
    }
    for (const [index, split] of (postDto.splits ?? []).entries()) {
      if (split.amount === undefined || split.amount === null) continue;
      assertAmountPrecision(
        split.amount,
        precisionCurrencyFor(places, scheduled.currencyCode),
        `splits[${index}].amount`,
      );
    }
    if (
      postDto.originalAmount !== undefined &&
      postDto.originalAmount !== null &&
      scheduled.originalCurrencyCode
    ) {
      assertAmountPrecision(
        postDto.originalAmount,
        precisionCurrencyFor(places, scheduled.originalCurrencyCode),
        "originalAmount",
      );
    }
  }

  /**
   * The received amounts an override's transfer lines state for THIS posting
   * (INV-SCHEDSPLITFX-001, -002): `of` answers for an override line, and
   * `continuing` for an inline line that states nothing and continues one (the
   * same id, target and amount). A figure applies only while the schedule's
   * account and the line's target still have the pair it was stated for; the
   * currencies are read only when some line states one.
   */
  private async overrideReceivedAmounts(
    scheduledTransactionId: string,
    lines: readonly OverrideSplit[] | null | undefined,
  ): Promise<{
    of: (line: OverrideSplit) => number | null;
    continuing: (line: {
      sourceSplitId?: string;
      transferAccountId?: string | null;
      amount: number;
    }) => number | null;
  }> {
    const stated = (lines ?? []).filter(
      (line) =>
        !!line.transferAccountId &&
        line.transferTargetAmount !== undefined &&
        line.transferTargetAmount !== null,
    );
    if (stated.length === 0) {
      return { of: () => null, continuing: () => null };
    }
    const currencies = await withScopedDb(this.dataSource, (m) =>
      loadReceivedAmountCurrencies(m, scheduledTransactionId, [
        ...new Set(stated.map((line) => line.transferAccountId!.toLowerCase())),
      ]),
    );
    const of = (line: OverrideSplit): number | null =>
      applicableReceivedAmount(
        line,
        currencies.source,
        line.transferAccountId
          ? currencies.targets.get(line.transferAccountId.toLowerCase())
          : null,
      );
    return {
      of,
      continuing: (inline) => {
        const source = inline.sourceSplitId
          ? stated.find((line) => line.id === inline.sourceSplitId)
          : undefined;
        return source &&
          source.transferAccountId?.toLowerCase() ===
            inline.transferAccountId?.toLowerCase() &&
          Number(source.amount) === Number(inline.amount)
          ? of(source)
          : null;
      },
    };
  }

  /**
   * The active scheduled investment transaction a brokerage trade pays: same
   * account, direction and security, its next (unposted) occurrence due within
   * `tradeScheduleWindowDays` of the trade's day, and the same commission (a
   * posting uses the schedule's own). Exactly one qualifies, or none: with two,
   * which bill the trade paid is a guess, and a guess marks the wrong one paid.
   * The schedule's funding account comes back with it, because posting the
   * occurrence settles through that account, so the card must show it.
   */
  async findInvestmentOccurrenceForTrade(
    userId: string,
    trade: {
      accountId: string;
      securityId: string;
      action: InvestmentAction;
      date: string;
      commission: number;
    },
  ): Promise<{
    id: string;
    name: string;
    dueDate: string;
    fundingAccountId: string | null;
  } | null> {
    const rows = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(ScheduledTransaction)
        .createQueryBuilder("st")
        .where("st.userId = :userId", { userId })
        .andWhere("st.isActive = true")
        .andWhere("st.isInvestment = true")
        .andWhere("st.accountId = :accountId", { accountId: trade.accountId })
        .andWhere("st.investmentAction = :action", { action: trade.action })
        .andWhere("st.investmentSecurityId = :securityId", {
          securityId: trade.securityId,
        })
        .andWhere(
          // Not `:date::date`: TypeORM reads the cast's `::date` as a second use
          // of a parameter named `date` and emits `$5:$5`, a syntax error.
          "st.nextDueDate BETWEEN (:tradeDate::date - :days::int) AND (:tradeDate::date + :days::int)",
          { tradeDate: trade.date, days: TRADE_SCHEDULE_WINDOW_DAYS },
        )
        .andWhere("COALESCE(st.investmentCommission, 0) = :commission", {
          commission: trade.commission,
        })
        .take(10)
        .getMany(),
    );
    const due = rows.filter(
      (row) =>
        Math.abs(daysBetweenYMD(trade.date, ensureYMD(row.nextDueDate))) <=
        tradeScheduleWindowDays(row.frequency, row.customRecurrence),
    );
    if (due.length !== 1) return null;
    const [row] = due;
    return {
      id: row.id,
      name: row.name,
      dueDate: ensureYMD(row.nextDueDate),
      fundingAccountId: FUNDING_ACCOUNT_ACTIONS.has(trade.action)
        ? (row.investmentFundingAccountId ?? null)
        : null,
    };
  }

  async post(
    userId: string,
    id: string,
    postDto?: PostScheduledTransactionDto,
    options: {
      requireActiveAutoPost?: boolean;
      /**
       * The occurrence the caller selected. When set, the post refuses with
       * `ConflictException` unless it is still the due one, instead of posting
       * whatever the schedule's `next_due_date` has advanced to since.
       */
      expectedDueDate?: string;
      /**
       * The occurrence a person was looking at when they pressed Post (the
       * date shown, which an override may have moved, and that override's id).
       * Refused with `ConflictException` before the lock and again under it
       * unless it is still the occurrence the schedule would post, so a stale
       * view cannot post the next occurrence early or pay an exhausted
       * schedule again (A26-S08-01). Set by the HTTP controller; the cron, the
       * AI action and the email receipt pin through `expectedDueDate`.
       */
      occurrencePin?: OccurrencePin;
      /**
       * The poster is a delegate acting as the owner (see
       * `TransactionsService.create`): the owner's structural rules are
       * skipped on the posted row. Set from the verified identity only.
       */
      actorIsNotOwner?: boolean;
      /**
       * Runs inside the posting transaction after the schedule is locked and
       * confirmed still due, before the occurrence is claimed or anything is
       * written; a throw rolls the whole post back. How an approved AI review
       * request is marked applied together with the occurrence it paid.
       */
      beforeWrite?: PostBeforeWrite;
      /**
       * Mark the occurrence paid WITHOUT writing any money: the payment already
       * exists in the ledger (a trade the person entered by hand, which an email
       * confirmed). The occurrence is claimed and the schedule advances exactly
       * as for a post; nothing is created.
       */
      recordOnly?: boolean;
      /**
       * The executed total and the rate a trade email's approved card showed
       * (INV-TRADE-001: the total is the fact, stored as given). An investment
       * posting then writes exactly what was approved rather than re-deriving
       * the total from a price and re-resolving the rate.
       */
      investmentFigures?: { totalAmount: number; exchangeRate: number };
      /**
       * Runs inside the posting transaction after an investment occurrence's
       * row is written, with its id; a throw rolls the whole post back. How a
       * trade email records the row its approval booked.
       */
      afterInvestmentWrite?: PostAfterInvestmentWrite;
      /**
       * The post takes the place of a bank row, inside the caller's
       * transaction: it books the row's amount and the reviewed lines as given,
       * and leaves everything it does after a commit to the caller. Answers null.
       */
      bankRow?: PostForBankRow;
    } = {},
  ): Promise<ScheduledTransaction | null> {
    const { bankRow } = options;
    const scheduled = await this.findOne(userId, id);

    const nextDueDateStr = ensureYMD(scheduled.nextDueDate);

    // The auto-post cron selects a due occurrence, then posts it. Without this,
    // a replica whose selection went stale -- another replica posted the
    // occurrence and advanced `next_due_date` in between -- re-read the row
    // above and posted the NEXT, not-yet-due occurrence: a fresh claim key, so
    // neither the claim nor the lock stopped it, and every extra replica
    // posted the bill once more (issue #1452). Refusing here keeps the loser
    // off the FX lookup; the under-lock check against `nextDueDateStr` below
    // is what holds it inside the posting transaction.
    if (
      options.expectedDueDate !== undefined &&
      nextDueDateStr !== ensureYMD(options.expectedDueDate)
    ) {
      throw new ConflictException(
        tr(
          "errors.scheduled.occurrenceAlreadyPosted",
          "This occurrence has already been posted.",
        ),
      );
    }

    const storedOverride = await withScopedDb(this.dataSource, (m) =>
      m
        .getRepository(ScheduledTransactionOverride)
        .createQueryBuilder("override")
        .where("override.scheduledTransactionId = :id", { id })
        .andWhere("override.originalDate = :nextDueDateStr", { nextDueDateStr })
        .getOne(),
    );
    if (options.occurrencePin) {
      assertOccurrencePin(
        nextDueDateStr,
        storedOverride,
        options.occurrencePin,
      );
    }

    const postDate =
      postDto?.transactionDate ||
      storedOverride?.overrideDate ||
      nextDueDateStr;

    const hasInlineAmount =
      postDto?.amount !== undefined && postDto?.amount !== null;
    const hasInlineCategoryId = postDto?.categoryId !== undefined;
    const hasInlineDescription = postDto?.description !== undefined;
    const hasInlineIsSplit =
      postDto?.isSplit !== undefined && postDto?.isSplit !== null;
    const hasInlineSplits = postDto?.splits && postDto.splits.length > 0;

    // A foreign-currency schedule holds its fixed amount in the entry currency,
    // so every per-occurrence amount -- the schedule's own, a stored override,
    // an inline `originalAmount` -- is read in that currency and converted at
    // the rate for the posting date. That is what makes a back-dated or
    // future-dated posting use that day's rate rather than the estimate the
    // bills list was showing.
    // The currencies' places, read once for the whole posting: every amount
    // derived below (a conversion, a re-summed parent, a compared echo) is
    // rounded at the schedule's currency precision, four for fiat and a coin's
    // own places otherwise (INV-MONEY-001).
    const currencyPlaces = await withScopedDb(this.dataSource, (m) =>
      loadCurrencyPlaces(m, [
        scheduled.currencyCode,
        scheduled.originalCurrencyCode,
      ]),
    );
    const moneyDecimals = moneyDecimalsForCode(
      currencyPlaces,
      scheduled.currencyCode,
    );

    // An estimated occurrence with no amount of its own posts the estimate for
    // the month it falls in -- the figure the bills list and the forecast
    // showed for it (issue #2096) -- never the stored snapshot. An unknown
    // estimate is refused: the person enters the amount instead. A
    // foreign-currency bill's estimate is the biller-currency amount, which
    // is converted at the posting date's rate below (issue #2458).
    const overrideStatesAmount =
      storedOverride?.amount !== null && storedOverride?.amount !== undefined;
    // Lines sent with the post, or an override's own split, carry the amount
    // themselves: the estimate is for a plain occurrence nobody priced.
    const postStatesLines =
      (hasInlineIsSplit && postDto?.isSplit === true) || !!hasInlineSplits;
    const isForeignSchedule =
      !!scheduled.originalCurrencyCode && scheduled.originalAmount !== null;
    const postStatesOriginalAmount =
      postDto?.originalAmount !== undefined && postDto?.originalAmount !== null;
    let estimatedAmount: number | null = null;
    let estimatedOriginalAmount: number | null = null;
    // A foreign bill's inline account-currency amount still needs a foreign
    // figure to derive its rate from: the month's estimate, not the snapshot.
    if (
      (!hasInlineAmount || isForeignSchedule) &&
      !postStatesLines &&
      !(isForeignSchedule && postStatesOriginalAmount) &&
      occurrenceFollowsEstimate(scheduled, storedOverride)
    ) {
      const estimated = await this.estimatedSnapshot(
        userId,
        estimateBasisOf(
          scheduled,
          storedOverride?.overrideDate
            ? ensureYMD(storedOverride.overrideDate)
            : null,
        ),
        storedOverride?.overrideDate
          ? ensureYMD(storedOverride.overrideDate)
          : nextDueDateStr,
      );
      if (isForeignSchedule) {
        estimatedOriginalAmount = estimated?.originalAmount ?? null;
      } else {
        estimatedAmount = estimated?.amount ?? null;
      }
      if (
        !hasInlineAmount &&
        (isForeignSchedule
          ? estimatedOriginalAmount === null
          : estimatedAmount === null)
      ) {
        throw new BadRequestException(
          tr(
            "errors.scheduled.estimateUnknown",
            "The estimated amount of this occurrence is unknown. Enter the amount to post it.",
          ),
        );
      }
    }

    const fx = await this.resolveFxForPosting(scheduled, postDto, {
      postDate,
      overrideAmount: storedOverride?.amount ?? null,
      moneyDecimals,
      estimatedOriginalAmount,
    });

    const finalAmount = fx
      ? fx.amount
      : hasInlineAmount
        ? Number(postDto.amount)
        : overrideStatesAmount
          ? Number(storedOverride.amount)
          : estimatedAmount !== null
            ? estimatedAmount
            : Number(scheduled.amount);

    const finalDescription = hasInlineDescription
      ? postDto.description
      : storedOverride?.description !== null &&
          storedOverride?.description !== undefined
        ? storedOverride.description
        : scheduled.description || undefined;

    // The schedule's stored reference is the default; a post that sends the
    // key (even empty) decides for itself, so a reference cleared in the post
    // dialog is not refilled from the schedule.
    const finalReferenceNumber =
      postDto?.referenceNumber !== undefined
        ? postDto.referenceNumber || undefined
        : scheduled.referenceNumber || undefined;

    const transactionPayload: any = {
      accountId: scheduled.accountId,
      transactionDate: postDate,
      payeeId: scheduled.payeeId || undefined,
      payeeName: scheduled.payeeName || undefined,
      amount: finalAmount,
      currencyCode: scheduled.currencyCode,
      description: finalDescription,
      referenceNumber: finalReferenceNumber,
      isCleared: false,
      tagIds:
        scheduled.tagIds && scheduled.tagIds.length > 0
          ? scheduled.tagIds
          : undefined,
      ...(fx
        ? {
            originalAmount: fx.originalAmount,
            originalCurrencyCode: scheduled.originalCurrencyCode,
            exchangeRate: fx.exchangeRate,
          }
        : {}),
    };

    const useSplits = hasInlineIsSplit
      ? postDto.isSplit
      : storedOverride?.isSplit !== null &&
          storedOverride?.isSplit !== undefined
        ? storedOverride.isSplit
        : scheduled.isSplit;

    if (useSplits) {
      // Each investment line posts its template's charge lines and income
      // category (docs/specs/investment-charges.md 2.4). A line the Post
      // dialog or an override carries states a commission alone, judged
      // against the template of the split it continues (spec 7.2), here,
      // before anything is written.
      const splitTemplates = templatesOfSplits(scheduled.splits ?? []);
      const chargeFormat =
        splitTemplates.length > 0
          ? await withScopedDb(this.dataSource, (m) =>
              chargeRefusalFormatFor(m, userId),
            )
          : null;
      const occurrenceCharges = (lines: readonly OccurrenceSplitLine[]) =>
        occurrenceSplitCharges(splitTemplates, lines, chargeFormat);
      const overrideReceived = await this.overrideReceivedAmounts(
        scheduled.id,
        storedOverride?.splits,
      );
      if (hasInlineSplits && postDto?.splits) {
        // Inline splits come from the client (the manual Post dialog resends the
        // scheduled/override splits verbatim). An investment line's stored FX
        // scalar must NOT be trusted just because it arrived as an explicit rate
        // -- that is the exact #1167 bypass (F5-1): the dialog round-trips the
        // persisted rate, and without re-resolution a since-changed pair commits
        // the stale figure. So each investment line is resolved through the same
        // effective-rate path as the stored surfaces: a rate whose recorded pair
        // still matches is reused, otherwise it is re-resolved for the current
        // pair. A line with no provenance is re-resolved, never trusted.
        //
        // The one case the echoed provenance cannot express is a rate the user
        // *edited* in the dialog (F2): its recorded pair is still the stale one, so
        // it would be re-resolved and the user's figure lost. Correlating each
        // inline line to its source split by id lets us tell an edited rate (its
        // value differs from the source's) from an unchanged echoed one, and honour
        // the edit against the current pair.
        const postSourceRate = new Map<string, number>();
        for (const s of scheduled.splits ?? []) {
          if (
            s.id &&
            s.investmentExchangeRate !== null &&
            s.investmentExchangeRate !== undefined
          ) {
            postSourceRate.set(s.id, Number(s.investmentExchangeRate));
          }
        }
        for (const s of storedOverride?.splits ?? []) {
          if (
            s.id &&
            s.investment?.exchangeRate !== null &&
            s.investment?.exchangeRate !== undefined
          ) {
            postSourceRate.set(s.id, Number(s.investment.exchangeRate));
          }
        }
        const inlineCharges = occurrenceCharges(
          postDto.splits.map((split) => ({
            sourceId: split.sourceSplitId,
            investment: split.investment,
          })),
        );
        transactionPayload.splits = await Promise.all(
          postDto.splits.map(async (split, splitIndex) => {
            if (split.investment) {
              const posted = inlineCharges[splitIndex];
              let fromCur = split.investment.exchangeRateFromCurrency;
              let toCur = split.investment.exchangeRateToCurrency;
              const incomingRate =
                split.investment.exchangeRate !== null &&
                split.investment.exchangeRate !== undefined
                  ? Number(split.investment.exchangeRate)
                  : null;
              const srcRate = split.sourceSplitId
                ? postSourceRate.get(split.sourceSplitId)
                : undefined;
              const userEdited =
                incomingRate !== null &&
                incomingRate > 0 &&
                // `rateExplicit` means the client asserts this rate is a deliberate
                // value for the current pair -- a new line, OR a continuing line
                // whose rate the user actually edited (incl. a same-value re-entry,
                // and a category->investment conversion). It is honoured regardless
                // of whether the row carries a sourceSplitId (issue #1167 R10-F2);
                // gating it on `!sourceSplitId` ignored the intent on exactly the
                // continuing rows that need it. A changed-from-source rate is also
                // fresh even when the client sent no explicit flag.
                (split.rateExplicit === true ||
                  (srcRate !== undefined && incomingRate !== srcRate));
              if (userEdited) {
                // A rate the user changed from the source is a fresh rate for the
                // current settlement pair, so stamp that pair -- reused (honoured),
                // not re-resolved.
                const settlement = lineSettlementAccounts(
                  scheduled.accountId,
                  split.investment.brokerageAccountId,
                );
                const pair =
                  await this.investmentTransactionsService.resolveSettlementCurrencyPair(
                    userId,
                    settlement.accountId,
                    settlement.fundingAccountId,
                    split.investment.securityId ?? null,
                  );
                fromCur = pair.from;
                toCur = pair.to;
              }
              const eff = await this.effectiveAmounts.resolveEffectiveSplitCash(
                userId,
                scheduled.accountId,
                split.investment.securityId,
                split.investment.action,
                Number(split.investment.quantity ?? 0),
                Number(split.investment.price ?? 0),
                posted?.commission ?? Number(split.investment.commission ?? 0),
                split.investment.exchangeRate,
                fromCur,
                toCur,
                postDate,
                undefined,
                split.investment.brokerageAccountId,
              );
              return {
                splitKind: split.splitKind,
                categoryId: split.categoryId || undefined,
                transferAccountId: split.transferAccountId || undefined,
                investment: withPostedCharges(
                  { ...split.investment, exchangeRate: eff.rate },
                  posted,
                ),
                amount: eff.amount,
                memo: split.memo || undefined,
              };
            }
            return {
              splitKind: split.splitKind,
              categoryId: split.categoryId || undefined,
              transferAccountId: split.transferAccountId || undefined,
              investment: split.investment,
              amount: Number(split.amount),
              // What the dialog says arrived. A line that omits the field and
              // continues an override line keeps that line's figure; `null`
              // is the dialog's emptied field, which asks for the market
              // conversion (INV-SCHEDSPLITFX-001).
              transferTargetAmount:
                split.transferTargetAmount === null
                  ? undefined
                  : (split.transferTargetAmount ??
                    overrideReceived.continuing(split) ??
                    undefined),
              memo: split.memo || undefined,
            };
          }),
        );
      } else if (storedOverride?.splits && storedOverride.splits.length > 0) {
        const overrideCharges = occurrenceCharges(
          storedOverride.splits.map((split) => ({
            sourceId: split.id,
            investment: split.investment as
              | {
                  action: InvestmentAction;
                  securityId?: string | null;
                  commission?: number | null;
                }
              | undefined,
          })),
        );
        transactionPayload.splits = await Promise.all(
          storedOverride.splits.map(async (split: any, splitIndex: number) => {
            if (split.investment) {
              const posted = overrideCharges[splitIndex];
              // Recompute the override split's effective rate AND cash amount so
              // a re-resolved rate never disagrees with a stale stored amount
              // (issue #1167).
              const eff = await this.effectiveAmounts.resolveEffectiveSplitCash(
                userId,
                scheduled.accountId,
                split.investment.securityId,
                split.investment.action,
                Number(split.investment.quantity ?? 0),
                Number(split.investment.price ?? 0),
                posted?.commission ?? Number(split.investment.commission ?? 0),
                split.investment.exchangeRate,
                split.investment.exchangeRateFromCurrency,
                split.investment.exchangeRateToCurrency,
                postDate,
                undefined,
                split.investment.brokerageAccountId,
              );
              return {
                splitKind: split.splitKind,
                categoryId: split.categoryId || undefined,
                transferAccountId: split.transferAccountId || undefined,
                investment: withPostedCharges(
                  { ...split.investment, exchangeRate: eff.rate },
                  posted,
                ),
                amount: eff.amount,
                memo: split.memo || undefined,
              };
            }
            return {
              splitKind: split.splitKind,
              categoryId: split.categoryId || undefined,
              transferAccountId: split.transferAccountId || undefined,
              investment: split.investment,
              amount: Number(split.amount),
              transferTargetAmount: overrideReceived.of(split) ?? undefined,
              memo: split.memo || undefined,
            };
          }),
        );
      } else if (scheduled.splits && scheduled.splits.length > 0) {
        transactionPayload.splits = await Promise.all(
          scheduled.splits.map(async (split) => {
            if (split.kind === SplitKind.INVESTMENT && split.investmentAction) {
              const quantity =
                split.investmentQuantity !== null &&
                split.investmentQuantity !== undefined
                  ? Number(split.investmentQuantity)
                  : 0;
              const price =
                split.investmentPrice !== null &&
                split.investmentPrice !== undefined
                  ? Number(split.investmentPrice)
                  : 0;
              // The template's lines, and the commission they come to.
              const template = splitTemplates.find(
                (candidate) => candidate.id === split.id,
              );
              const posted = template
                ? templateChargesToPost(template)
                : undefined;
              const commission =
                posted?.commission ??
                (split.investmentCommission !== null &&
                split.investmentCommission !== undefined
                  ? Number(split.investmentCommission)
                  : 0);
              // Recompute the split's rate AND cash amount from the effective
              // (stored-if-valid, else re-resolved) rate so the two agree at
              // posting (issue #1167). Otherwise a re-resolved rate beside a
              // stale stored amount fails createEmbeddedForSplit's check.
              const eff = await this.effectiveAmounts.resolveEffectiveSplitCash(
                userId,
                scheduled.accountId,
                split.investmentSecurityId,
                split.investmentAction,
                quantity,
                price,
                commission,
                split.investmentExchangeRate,
                split.investmentExchangeRateFromCurrency,
                split.investmentExchangeRateToCurrency,
                postDate,
                undefined,
                split.investmentBrokerageAccountId,
              );
              return {
                splitKind: split.kind,
                categoryId: split.categoryId || undefined,
                transferAccountId: split.transferAccountId || undefined,
                investment: withPostedCharges(
                  {
                    action: split.investmentAction,
                    brokerageAccountId:
                      split.investmentBrokerageAccountId ?? undefined,
                    securityId: split.investmentSecurityId || undefined,
                    quantity,
                    price,
                    commission,
                    exchangeRate: eff.rate,
                  },
                  posted,
                ),
                amount: eff.amount,
                memo: split.memo || undefined,
                tagIds:
                  split.tags && split.tags.length > 0
                    ? split.tags.map((t) => t.id)
                    : undefined,
              };
            }
            return {
              splitKind: split.kind,
              categoryId: split.categoryId || undefined,
              transferAccountId: split.transferAccountId || undefined,
              investment: undefined,
              amount: Number(split.amount),
              memo: split.memo || undefined,
              tagIds:
                split.tags && split.tags.length > 0
                  ? split.tags.map((t) => t.id)
                  : undefined,
            };
          }),
        );
      }

      // A bank row's lines post as they were reviewed: their structure is the
      // occurrence's, their amounts add up to what the bank moved.
      if (bankRow) {
        const own = storedOverride?.splits?.length
          ? storedOverride.splits
          : (scheduled.splits ?? []);
        transactionPayload.splits = this.reviewedBankRowLines(
          transactionPayload.splits ?? [],
          own.map(occurrenceLineId),
          bankRow.lineAmounts,
        );
      }

      // Investment split amounts above are recomputed from the effective FX rate
      // (issue #1167), on every surface -- inline, override and base scheduled
      // splits. A re-resolved rate produces a new cash amount, so the parent must
      // be re-summed to match or `validateSplitAmountSum` refuses the whole post.
      // Inline splits are re-resolved too (F5-1), so their parent must be re-summed
      // as well -- the client's parent amount was computed from the stale rate.
      const hasInvestmentSplits =
        Array.isArray(transactionPayload.splits) &&
        transactionPayload.splits.some((s: any) => s.investment);
      if (hasInvestmentSplits) {
        transactionPayload.amount = sumMoney(
          transactionPayload.splits.map((s: any) => Number(s.amount)),
          moneyDecimals,
        );
      }
    } else {
      const finalCategoryId = hasInlineCategoryId
        ? postDto.categoryId
        : storedOverride?.categoryId !== null &&
            storedOverride?.categoryId !== undefined
          ? storedOverride.categoryId
          : scheduled.categoryId || undefined;
      transactionPayload.categoryId = finalCategoryId || undefined;
    }

    // A transfer's authorization is decided here, before the transaction opens.
    //
    // `accountAccessFor` loads the account by id under `withSystemContext` --
    // learning a foreign account's owner is the decision input -- and a
    // system-identity `withScopedDb` cannot join a user-identity transaction:
    // it throws `IDENTITY_MISMATCH_MESSAGE` rather than quietly running under
    // the outer GUCs. Calling `createTransfer` inside the block below therefore
    // failed every scheduled transfer post, cron and manual alike. Preparing
    // first is also the standing rule (docs/backend/database-access-and-tenancy.md: "Decide authorization
    // first"), and it puts the transfer's reads in the same place as the FX
    // lookup -- above the transaction, with everything else that reaches
    // outside it.
    const transferCategoryId = hasInlineCategoryId
      ? postDto.categoryId
      : storedOverride?.categoryId !== null &&
          storedOverride?.categoryId !== undefined
        ? storedOverride.categoryId
        : scheduled.categoryId || undefined;
    const transferDto: CreateTransferDto | null =
      !scheduled.isInvestment &&
      scheduled.isTransfer &&
      scheduled.transferAccountId
        ? {
            fromAccountId: scheduled.accountId,
            toAccountId: scheduled.transferAccountId,
            amount: Math.abs(finalAmount),
            transactionDate: postDate,
            // Currency codes are deliberately not sent: the transfer service
            // derives both from the accounts. A schedule stores only its source
            // currency, so supplying that and nothing else is what made a
            // cross-currency scheduled transfer post at 1:1 with the
            // destination row mislabelled (audit P5-002). Sending a stored code
            // that has since gone stale would now fail the posting instead,
            // which is no better.
            description: finalDescription || undefined,
            referenceNumber: finalReferenceNumber,
            payeeId: scheduled.payeeId || undefined,
            payeeName: scheduled.payeeName || undefined,
            // Carry the schedule's category onto the posted transfer (both
            // legs), so a categorized scheduled transfer behaves like a one-off
            // one (#743). Same precedence as the non-transfer branch: inline
            // override > stored occurrence override > the schedule's own
            // category.
            categoryId: transferCategoryId || undefined,
            tagIds:
              scheduled.tagIds && scheduled.tagIds.length > 0
                ? scheduled.tagIds
                : undefined,
          }
        : null;
    const preparedTransfer =
      transferDto === null
        ? null
        : bankRow
          ? this.bankRowTransfer(bankRow.preparedTransfer, transferDto)
          : await this.transactionsService.prepareTransfer(userId, transferDto);

    // ONE transaction from here down: the occurrence claim, the money it
    // creates, the override it consumes and the schedule advancement.
    //
    // Before this, the financial transaction committed in its own transaction
    // and `nextDueDate` advanced in a second one. Every way of getting between
    // the two produced the same bill paid twice -- two replicas firing the same
    // hourly cron, a manual post racing it, or a crash after the money
    // committed. Opening balance 100.00 and one due -50.00: the account ends at
    // 0.00 instead of 50.00 (audit P4-004).
    //
    // Nested service calls join this transaction, so a refusal below rolls the
    // money back with it. The schedule's own account-currency FX lookup
    // (resolveFxForPosting) has already run above. One external call is NOT
    // hoisted: an investment's cash-settlement FX is resolved inside
    // postInvestment -> InvestmentTransactionsService.create, which can fetch a
    // cross-currency rate from the quote provider while this lock is held. That
    // is a pre-existing cost (a network round-trip inside the transaction), not
    // a correctness bug -- rollback still unwinds cleanly -- and is tracked as a
    // follow-up rather than reshaped here.
    let writtenTransfer: { savedFromId: string; savedToId: string } | undefined;
    // What the posting wrote, recorded after the commit as its one history
    // entry, whose undo also rewinds the schedule (issue #2165). Unset when the
    // posting wrote no money of its own, and for a transfer with a leg in
    // another owner's account, which keeps the transfer's per-owner entries.
    let posting:
      { name: string; snapshot: ScheduledPostingSnapshot } | undefined;
    // A managed loan bill whose debt is already retired posts NO money. The
    // occurrence is still claimed and the schedule still advances, so nothing
    // retries it; the post-commit recalculation then deactivates the schedule
    // (a revolving line of credit stays active, since it can be drawn again).
    let skipFinancialWrite = false;
    const removedAfterOnce = await withScopedDb(this.dataSource, async (m) => {
      // First lock: the posted row's category (and its lines') is fitted under
      // the shared category-owner lock, which comes before the schedule's and
      // the override's row locks below (`common/db/locks.ts`); the create's
      // own fit takes it again, re-entrant.
      await lockCategoryOwnerShared(m, userId);
      // Lock the schedule and confirm this occurrence is still the due one. A
      // poster that lost the race finds next_due_date already advanced.
      const current = await m.findOne(ScheduledTransaction, {
        where: { id, userId },
        lock: { mode: "pessimistic_write" },
      });
      if (!current) {
        throw new NotFoundException(
          tr(
            "errors.scheduled.notFound",
            `Scheduled transaction with ID ${id} not found`,
            { id },
          ),
        );
      }
      if (ensureYMD(current.nextDueDate) !== nextDueDateStr) {
        throw new ConflictException(
          tr(
            "errors.scheduled.occurrenceAlreadyPosted",
            "This occurrence has already been posted.",
          ),
        );
      }

      // Nothing left to post: the cron stops at a zero count or past `end_date`,
      // a manual post of the consumed slot would be an extra payment.
      assertScheduleHasOccurrence(current);

      // The transfer/plain payloads (preparedTransfer, transactionPayload) and
      // the FX amount were prepared from the pre-lock `scheduled` snapshot. If a
      // concurrent edit changed what the schedule *is* -- kind, accounts, amount,
      // currency, or any investment scalar -- committing the prepared write would
      // post a different operation than the row now describes (e.g. a plain
      // expense edited to a transfer, so money leaves but nothing arrives). Refuse
      // and let the caller reload (issue #1154 review). The occurrence-claim and
      // the row lock guarantee no double-post; this guards against a stale-shape
      // post. Cron treats the ConflictException as "claimed elsewhere" and skips.
      if (!sameScheduleMutationBasis(scheduled, current)) {
        throw new ConflictException(
          tr(
            "errors.scheduled.changedConcurrently",
            "The scheduled transaction changed during the operation. Reload it and retry.",
          ),
        );
      }

      // An amount the poster typed for this occurrence is refused, before
      // anything is written, when it carries more places than its currency
      // does (INV-MONEY-001); stored amounts were held to it when written.
      this.assertPostAmountsPrecision(postDto, scheduled, currencyPlaces);

      // The occurrence override is a mutable row of its own, read before this
      // lock. Re-read it under the lock and refuse if it changed, so a
      // concurrently-edited override is neither posted stale nor deleted
      // unread (issue #1154 review).
      const lockedOverride = await m
        .getRepository(ScheduledTransactionOverride)
        .findOne({
          where: { scheduledTransactionId: id, originalDate: nextDueDateStr },
          lock: { mode: "pessimistic_write" },
        });
      if (options.occurrencePin) {
        assertOccurrencePin(
          ensureYMD(current.nextDueDate),
          lockedOverride,
          options.occurrencePin,
        );
      }
      // Cron selected this occurrence when it auto-posted; if the user turned
      // the schedule inactive, or auto-posting off for the schedule or this
      // occurrence, after selection but before the lock, the automatic post
      // must not fire (issue #1154 re-review). Judged on the locked rows by the
      // cron's own rule. Manual posts do not pass this option, so an explicit
      // user post of an inactive schedule still works.
      if (
        options.requireActiveAutoPost &&
        !occurrenceAutoPosts(current, lockedOverride)
      ) {
        throw new ConflictException(
          tr(
            "errors.scheduled.changedConcurrently",
            "The scheduled transaction changed during the operation. Reload it and retry.",
          ),
        );
      }
      // Whose write the posted row is (INV-RULE-001). A person's post is the
      // poster's: a delegate acting as the owner says so. The cron's
      // automatic post has no actor of its own, so it is the write of
      // whoever last wrote what it posts, read under the locks above: the
      // schedule, and this occurrence's override. Either written by an acting
      // delegate skips the owner's structural rules, as the delegate's own
      // post would.
      const actorIsNotOwner =
        options.actorIsNotOwner === true ||
        (options.requireActiveAutoPost === true &&
          (current.writtenByDelegate === true ||
            lockedOverride?.writtenByDelegate === true));
      if (
        !sameOverrideMutationBasis(storedOverride, lockedOverride) ||
        (storedOverride?.updatedAt?.getTime() ?? null) !==
          (lockedOverride?.updatedAt?.getTime() ?? null)
      ) {
        throw new ConflictException(
          tr(
            "errors.scheduled.changedConcurrently",
            "The scheduled transaction changed during the operation. Reload it and retry.",
          ),
        );
      }

      // Split lines are money-shaping, not metadata (a transfer split moves the
      // target account; an investment split creates an embedded trade), and the
      // payload built them from the pre-lock `scheduled.splits`. When the post
      // actually uses the base scheduled splits -- no inline splits and no
      // override splits -- re-read the set under the parent lock and refuse if it
      // changed, so a concurrently-retargeted split cannot post money to the old
      // account (issue #1154 re-review). This is a point-in-time comparison, so
      // what it protects against depends on when the other writer commits.
      // Writers that serialize on the parent lock (the loan recalculator) cannot
      // mutate the split set after this read at all -- the lock is held until the
      // post commits. A writer that does NOT take the parent lock can still
      // commit a change *after* this comparison and before the post commits; the
      // only such known path is bulk category reassignment, whose residual
      // effect is categorization-only (no amount or account routing changes), so
      // it is accepted here rather than made to lock every affected parent.
      const usesScheduledSplits =
        useSplits &&
        !hasInlineSplits &&
        !(lockedOverride?.splits && lockedOverride.splits.length > 0);
      if (usesScheduledSplits) {
        const currentSplits = await m
          .getRepository(ScheduledTransactionSplit)
          .find({ where: { scheduledTransactionId: id }, relations: ["tags"] });
        if (!sameScheduledSplitBasis(scheduled.splits ?? [], currentSplits)) {
          throw new ConflictException(
            tr(
              "errors.scheduled.changedConcurrently",
              "The scheduled transaction changed during the operation. Reload it and retry.",
            ),
          );
        }

        // A loan template's stored P/I split is derived state, computed when
        // the PREVIOUS occurrence posted; a principal movement committed since
        // (a standalone overpayment, a void, an import) leaves it stale, and no
        // mutation path recalculates it. So the occurrence being posted
        // re-resolves its allocation from the ledger through its own due date,
        // here at the consumption boundary -- under the parent lock, inside
        // this transaction (issue #1253, finding PR-1254-01). When nothing
        // moved in between this resolves to the persisted amounts exactly.
        //
        // Only the plain base-split path resolves: an inline or override
        // amount is the user's explicit statement for this occurrence, an FX
        // schedule prices in another currency, and investments/transfers do
        // not carry the loan template shape. The resolver itself returns null
        // for anything that is not a managed loan template.
        if (
          !current.isInvestment &&
          !preparedTransfer &&
          !fx &&
          !hasInlineAmount &&
          storedOverride?.amount == null
        ) {
          // The boundary is the date this occurrence's money actually moves --
          // `postDate`, which an override can move off the recurrence slot --
          // because that is the date the interest accrues to.
          // Held from here until commit, so the debt this prices cannot move
          // underneath it.
          await this.lockLoanLedgerForPricing(
            m,
            userId,
            current.accountId,
            currentSplits,
          );
          const loanAllocation =
            await this.loanService.resolvePostingAllocation(
              current,
              currentSplits,
              postDate,
            );
          // The payload rows were mapped 1:1 (in order) from the pre-lock
          // scheduled.splits, which the basis guard above just proved
          // identical to the locked set -- so the source split id addresses
          // each payload row.
          const applyLineAmounts = (amountsBySplitId: Map<string, number>) => {
            transactionPayload.splits = transactionPayload.splits.map(
              (payloadSplit: any, index: number) => {
                const sourceId = scheduled.splits?.[index]?.id;
                const resolvedAmount = sourceId
                  ? amountsBySplitId.get(sourceId)
                  : undefined;
                return resolvedAmount !== undefined
                  ? { ...payloadSplit, amount: resolvedAmount }
                  : payloadSplit;
              },
            );
          };
          if (loanAllocation.kind === "retired") {
            // Nothing is owed through this occurrence's boundary, and every
            // line of this bill is one the payoff settles. Consume the
            // occurrence without moving money: charging the stale installment
            // would record interest against a debt that no longer exists and
            // push the loan into credit.
            skipFinancialWrite = true;
          } else if (loanAllocation.kind === "allocation") {
            applyLineAmounts(loanAllocation.amountsBySplitId);
            // A re-resolved child moves the parent with it, or the split
            // validator's exact-4dp equality refuses the whole post.
            transactionPayload.amount = sumMoney(
              transactionPayload.splits.map((s: any) => Number(s.amount)),
              moneyDecimals,
            );
          } else if (
            !transactionPayload.splits.some((s: any) => s.investment)
          ) {
            // A template the loan pricing does not re-divide (no loan, or one
            // carrying an escrow line) is booked in the currency's smallest
            // unit all the same, exactly as the Post dialog pre-fills it, so
            // the occurrence does not post 1,170.6458 from one button and
            // 1,170.65 from the other (issue #1581). An investment line's
            // amount is its trade's cash impact and is not rounded here.
            const booked = await this.loanService.bookTemplateAtMinorUnit(
              current,
              currentSplits,
            );
            applyLineAmounts(booked.amountsBySplitId);
            transactionPayload.amount = booked.parentAmount;
          }
        }
      }

      // The same re-resolution for the manual Post dialog, which is the path
      // users actually take and which does NOT reach the block above: the
      // dialog echoes the stored template back as INLINE splits, so
      // `usesScheduledSplits` is false and the occurrence would post the stale
      // allocation the auto-post path just learned to avoid -- the same
      // occurrence posting two different amounts depending on which button was
      // pressed.
      //
      // An echo is not an instruction. Each inline line names its source split
      // (`sourceSplitId`), so an UNCHANGED echo re-resolves while a figure the
      // user actually typed is honoured -- the distinction the FX path above
      // already draws for a rate the dialog round-trips (issue #1167 F5-1).
      if (
        useSplits &&
        hasInlineSplits &&
        !current.isInvestment &&
        !preparedTransfer &&
        !fx
      ) {
        const lockedSplits = await m
          .getRepository(ScheduledTransactionSplit)
          .find({ where: { scheduledTransactionId: id } });
        const storedById = new Map(
          lockedSplits.map((split) => [
            split.id,
            roundMoney(Number(split.amount), moneyDecimals),
          ]),
        );
        const rows = transactionPayload.splits as any[];
        // The dialog sends the parent `amount` on EVERY non-foreign post -- it
        // is the same echo the lines are, not a typed instruction -- so gating
        // this on `!hasInlineAmount` made the whole block unreachable from the
        // only surface that produces inline splits. The amount is an echo when
        // it still equals what the locked template holds; a figure the user
        // actually changed is their statement and posts as given.
        const echoes = (
          parentAmount: number,
          lineAmounts: Map<string, number>,
        ): boolean =>
          (!hasInlineAmount ||
            roundMoney(Number(postDto?.amount), moneyDecimals) ===
              roundMoney(parentAmount, moneyDecimals)) &&
          Array.isArray(rows) &&
          rows.length === lockedSplits.length &&
          rows.every((row, index) => {
            const sourceId = postDto?.splits?.[index]?.sourceSplitId;
            return (
              !!sourceId &&
              lineAmounts.has(sourceId) &&
              lineAmounts.get(sourceId) ===
                roundMoney(Number(row.amount), moneyDecimals)
            );
          });
        // Every line must echo a stored line at its stored amount; one typed
        // figure (or one line that names no source) makes the whole set the
        // user's own statement, which posts as given. The dialog pre-fills a
        // template priced at 4dp in the currency's smallest unit, the rounding
        // difference on the principal line (issue #1581), so that booking of
        // the stored template is an echo too -- compared exactly, never with a
        // tolerance, so a cent the user typed is still theirs.
        const exactEcho = echoes(Number(current.amount), storedById);
        const bookedTemplate = exactEcho
          ? null
          : await this.loanService.bookTemplateAtMinorUnit(
              current,
              lockedSplits,
            );
        const isUnchangedEcho =
          exactEcho ||
          (bookedTemplate !== null &&
            echoes(
              bookedTemplate.parentAmount,
              bookedTemplate.amountsBySplitId,
            ));
        if (isUnchangedEcho) {
          await this.lockLoanLedgerForPricing(
            m,
            userId,
            current.accountId,
            lockedSplits,
          );
          const loanAllocation =
            await this.loanService.resolvePostingAllocation(
              current,
              lockedSplits,
              postDate,
            );
          if (loanAllocation.kind === "retired") {
            skipFinancialWrite = true;
          } else if (loanAllocation.kind === "allocation") {
            transactionPayload.splits = rows.map((row, index) => {
              const sourceId = postDto?.splits?.[index]?.sourceSplitId;
              const resolved = sourceId
                ? loanAllocation.amountsBySplitId.get(sourceId)
                : undefined;
              return resolved !== undefined
                ? { ...row, amount: resolved }
                : row;
            });
            transactionPayload.amount = sumMoney(
              transactionPayload.splits.map((s: any) => Number(s.amount)),
              moneyDecimals,
            );
          }
        }
      }

      // A deduction line a payroll rule names is reduced to the room left
      // under its yearly maximum on the posting date, whichever path built
      // the lines (base, override or the dialog's echo): the cap is a
      // ceiling, read under this lock from the ledger as it stands
      // (docs/specs/payroll-deductions.md decision 5, INV-PAYROLL-002). An
      // FX, investment or transfer posting carries no such line and is left
      // alone; a re-summed parent keeps the split validator satisfied.
      if (
        useSplits &&
        !current.isInvestment &&
        !preparedTransfer &&
        !fx &&
        !skipFinancialWrite &&
        Array.isArray(transactionPayload.splits) &&
        !transactionPayload.splits.some((s: any) => s.investment)
      ) {
        const rules = await m.getRepository(PayrollDeductionRule).find({
          where: { scheduledTransactionId: id, userId },
          // The figures of the posting date's own period (spec section 11).
          relations: ["periods"],
        });
        // Two bills on one category draw down one maximum: queue behind
        // the other poster before the paid figure is read. The schedule row
        // is already locked; every payroll poster takes the two in that
        // order, so they cannot cross (docs/concurrency-and-idempotency.md).
        const categoryIds = [...new Set(rules.map((r) => r.categoryId))];
        await acquireAdvisoryLocks(
          m,
          LockScope.PayrollCategory,
          categoryIds.map((c) => `${userId}:${c}`),
        );
        const peers = await loadPooledPeerRules(
          m,
          userId,
          id,
          categoryIds,
          current.currencyCode,
        );
        const capped = await applyPayrollDeductionCaps(
          m,
          userId,
          rules,
          current.currencyCode,
          postDate,
          transactionPayload.splits as any[],
          peers,
        );
        if (capped.changed && bankRow) {
          // The bank moved a stated amount, so a line cannot shrink here
          // without the total: the lines are reviewed again instead.
          throw new ConflictException(
            tr(
              "errors.scheduled.bankRowOverDeductionMaximum",
              "A deduction of this scheduled transaction has reached its yearly maximum. Post it from Bills & Deposits.",
            ),
          );
        }
        if (capped.changed) {
          transactionPayload.splits = capped.splits;
          transactionPayload.amount = sumMoney(
            capped.splits.map((s: any) => Number(s.amount)),
            moneyDecimals,
          );
        }
      }

      await options.beforeWrite?.(m);

      // Claim the occurrence. The unique key on
      // (scheduled_transaction_id, original_due_date) is what makes the claim
      // the serialization point rather than the lock alone: it survives a
      // crash, and manual and automatic posting both go through it, as does
      // a rule's settlement of a bank row against the same occurrence
      // (INV-LOAN-008).
      const claimed = returnedRows<{ id: string }>(
        await m.query(
          `INSERT INTO scheduled_transaction_postings
             (scheduled_transaction_id, original_due_date, posted_date)
           VALUES ($1, $2, $3)
           ON CONFLICT (scheduled_transaction_id, original_due_date) DO NOTHING
           RETURNING id`,
          [id, nextDueDateStr, postDate],
        ),
      );
      if (claimed.length === 0) {
        throw new ConflictException(
          tr(
            "errors.scheduled.occurrenceAlreadyPosted",
            "This occurrence has already been posted.",
          ),
        );
      }
      const claimId = claimed[0].id;
      let postedMoney: ScheduledPostingMoney | null = null;

      if (options.recordOnly) {
        // The payment is already in the ledger: claim and advance only.
      } else if (current.isInvestment) {
        // Post from the locked row, not the pre-lock `scheduled` snapshot: a
        // concurrent edit that switched the action/funding/security between the
        // snapshot read and this lock would otherwise post the stale action to
        // the stale account (issue #1154 review). `current` carries the
        // authoritative scalar investment fields; postInvestment reads only
        // those, and the nested create resolves its own settlement account.
        const investmentTransactionId = await this.postInvestment(
          userId,
          current,
          postDto,
          postDate,
          lockedOverride,
          options.investmentFigures,
        );
        await options.afterInvestmentWrite?.(m, investmentTransactionId);
        postedMoney = {
          kind: "investment",
          investmentTransactionId,
          securityId: current.investmentSecurityId ?? null,
        };
      } else if (preparedTransfer) {
        // Already validated and authorized above; only the writes join this
        // transaction, so the legs and their balance updates commit with the
        // occurrence claim.
        writtenTransfer = await this.transactionsService.writeTransferLegs(
          preparedTransfer,
          m,
        );
        await this.recordClaimTransaction(
          m,
          claimId,
          writtenTransfer.savedFromId,
        );
        await bankRow?.onWritten(m, writtenTransfer.savedFromId);
        if (!preparedTransfer.hasForeignLeg) {
          postedMoney = {
            kind: "transfer",
            fromTransactionId: writtenTransfer.savedFromId,
            toTransactionId: writtenTransfer.savedToId,
            fromAccountId: preparedTransfer.dto.fromAccountId,
            toAccountId: preparedTransfer.dto.toAccountId,
          };
        }
      } else if (!skipFinancialWrite) {
        const created = await this.transactionsService.create(
          userId,
          transactionPayload,
          {
            // Server-set: the row pays the occurrence claimed above, so the
            // owner's settlement rules refuse it (row_from_scheduled_posting).
            fromScheduledPosting: true,
            // The posting's own entry, after the commit, undoes the row.
            recordHistory: false,
            ...(actorIsNotOwner ? { actorIsNotOwner: true } : {}),
            ...(bankRow ? { deferDerivedRecompute: bankRow.afterCommit } : {}),
          },
        );
        await this.recordClaimTransaction(m, claimId, created.id);
        await bankRow?.onWritten(m, created.id);
        postedMoney = { kind: "transaction", transactionId: created.id };
      } else {
        this.logger.log(
          `Scheduled loan payment ${id} posted no money: the loan owes nothing ` +
            `through ${postDate}. The occurrence is consumed so it is not retried; ` +
            `the schedule deactivates unless it is a revolving line of credit.`,
        );
      }

      // Read before the occurrence's override is removed, so the undo puts
      // it back with the rest.
      const isOnce = current.frequency === "ONCE";
      const removedSchedule =
        postedMoney && isOnce
          ? await snapshotRemovedSchedule(m, id)
          : undefined;
      const baseline =
        postedMoney && !isOnce ? await cursorBaseline(m, current) : undefined;
      const recordPosting = (
        cursor?: ScheduleCursorChange,
        laterClaimedSlots?: string[],
      ): void => {
        if (!postedMoney) return;
        posting = {
          name: current.name,
          snapshot: {
            scheduledTransactionId: id,
            claimId,
            dueDate: nextDueDateStr,
            money: postedMoney,
            ...(cursor ? { cursor } : {}),
            ...(laterClaimedSlots && laterClaimedSlots.length > 0
              ? { laterClaimedSlots }
              : {}),
            ...(cursor && current.amountIsEstimated
              ? { estimatedAmount: Number(current.amount) }
              : {}),
            ...(cursor &&
            current.amountIsEstimated &&
            current.originalCurrencyCode &&
            current.originalAmount !== null
              ? {
                  estimatedEntry: {
                    originalAmount: Number(current.originalAmount),
                    originalCurrencyCode: current.originalCurrencyCode,
                    exchangeRate: Number(current.exchangeRate),
                  },
                }
              : {}),
            ...(removedSchedule ? { removedSchedule } : {}),
          },
        };
      };

      if (lockedOverride) {
        await m.remove(lockedOverride);
      }

      if (isOnce) {
        // One-time bill or deposit: remove the scheduled transaction entirely
        // after posting so it disappears from the Bills & Deposits page.
        // Splits, overrides and the posting claim are cleaned up via
        // ON DELETE CASCADE.
        await m.delete(ScheduledTransaction, id);
        recordPosting();
        return true;
      }

      // Recurring frequency: advance nextDueDate, prune stale overrides,
      // decrement occurrencesRemaining, deactivate if past endDate.
      //
      // From `current`, the locked row, not from the `scheduled` snapshot
      // taken before the transaction: a concurrent edit to occurrencesRemaining
      // or endDate would otherwise be reverted by this advancement. The
      // consumed slots are the occurrence claimed above and every claim at or
      // after it: a settlement rule may hold a later slot (INV-LOAN-008), and a
      // cursor left on it would refuse every later post (A26-S08-03).
      const consumedSlots = new Set([
        nextDueDateStr,
        ...(await claimedSlotsFrom(m, id, nextDueDateStr)),
      ]);
      const advance = await advanceScheduleCursor(m, current, consumedSlots);
      recordPosting(
        baseline ? cursorChangeOf(baseline, advance) : undefined,
        [...consumedSlots].filter((slot) => slot !== nextDueDateStr),
      );
      return false;
    });

    // Everything below follows the commit. A bank row's posting has not
    // committed yet -- its transaction is the import's -- so the steps are left
    // to the import, which runs them once its own commit has succeeded.
    const afterCommit = async (
      step: string,
      fn: () => Promise<unknown>,
    ): Promise<void> => {
      if (!bankRow) return this.afterPostCommit(id, step, fn);
      bankRow.afterCommit.steps.set(`${id}:${step}`, () =>
        this.afterPostCommit(id, step, fn),
      );
    };

    // The transfer's post-commit half: net-worth recalculation, tags and the
    // action-history entry. Deliberately after the transaction rather than
    // inside it -- the history recorder swallows its own failures, so nesting it
    // would either abort the posting with `25P02` or lose the undo entry.
    if (preparedTransfer && writtenTransfer) {
      const prepared = preparedTransfer;
      const written = writtenTransfer;
      const recordHistory = posting === undefined;
      bankRow?.afterCommit.accountIds.add(prepared.dto.toAccountId);
      await afterCommit(`completeTransfer:${written.savedFromId}`, () =>
        this.transactionsService.completeTransfer(
          prepared,
          written.savedFromId,
          written.savedToId,
          { recordHistory },
        ),
      );
    }

    if (posting) {
      const recorded = posting;
      if (bankRow) {
        // Awaited, unlike a single post's: an import can post two occurrences
        // of one schedule, and Undo takes the newest entry, so they are
        // written in the order they posted.
        await afterCommit(`recordPosted:${nextDueDateStr}`, () =>
          this.recordPosted(userId, recorded),
        );
      } else {
        void this.recordPosted(userId, recorded);
      }
    }

    if (removedAfterOnce) {
      return null;
    }

    if (scheduled.splits && scheduled.splits.length > 0) {
      // Do not pass a loan id captured off the pre-lock snapshot: the
      // recalculation locks the parent and derives the loan from the current
      // split set itself, so a concurrent retarget (Loan A -> Loan B) cannot
      // recalculate the wrong loan (issue #1154 re-review).
      await afterCommit("recalculateLoanPaymentSplits", () =>
        this.loanService.recalculateLoanPaymentSplits(id),
      );
    }

    // The posting moved the cursor and, usually, added a payment to the
    // history: the snapshot follows the new next occurrence (issue #2096).
    if (scheduled.amountIsEstimated) {
      await afterCommit("refreshEstimateSnapshot", () =>
        this.refreshEstimateSnapshot(userId, id),
      );
    }

    if (bankRow) return null;
    return this.findOne(userId, id);
  }

  /**
   * The occurrence's lines at the amounts reviewed for a bank row. They name
   * exactly the lines the posting builds, or the occurrence is not the one
   * reviewed. A line whose amount changed drops the received amount stated for
   * the old one (INV-SCHEDSPLITFX-001): the market conversion applies.
   */
  private reviewedBankRowLines(
    lines: readonly any[],
    ids: readonly string[],
    amounts: ReadonlyMap<string, number> | null,
  ): any[] {
    if (
      amounts === null ||
      lines.length !== ids.length ||
      amounts.size !== ids.length ||
      !ids.every((lineId) => amounts.has(lineId)) ||
      lines.some((line) => line.investment)
    ) {
      throw this.changedConcurrently();
    }
    return lines.map((line, index) => {
      const amount = amounts.get(ids[index])!;
      return amount === Number(line.amount)
        ? line
        : { ...line, amount, transferTargetAmount: undefined };
    });
  }

  /**
   * A bank row's transfer: the authorization and the rate decided before the
   * import's transaction, with the payload this posting builds. The two agree
   * on what they decided, or the schedule moved in between.
   */
  private bankRowTransfer(
    prepared: PreparedTransfer | null,
    dto: CreateTransferDto,
  ): PreparedTransfer {
    if (
      prepared === null ||
      prepared.hasForeignLeg ||
      prepared.dto.fromAccountId !== dto.fromAccountId ||
      prepared.dto.toAccountId !== dto.toAccountId ||
      prepared.dto.amount !== dto.amount ||
      prepared.dto.transactionDate !== dto.transactionDate
    ) {
      throw this.changedConcurrently();
    }
    return {
      ...prepared,
      dto,
      fromPayeeName: dto.payeeName || null,
      toPayeeName: dto.payeeName || null,
    };
  }

  /**
   * Authorize and price the transfer a bank row would post for a transfer
   * schedule. Called before the import's transaction opens: the account reads
   * run under another identity, which cannot join it (`prepareTransfer`).
   */
  prepareBankRowTransfer(
    userId: string,
    transfer: Pick<
      CreateTransferDto,
      "fromAccountId" | "toAccountId" | "amount" | "transactionDate"
    >,
  ): Promise<PreparedTransfer> {
    return this.transactionsService.prepareTransfer(userId, transfer);
  }

  /**
   * Resolve the rates the transfer lines of a bank row's split convert at,
   * before the import's transaction opens: a missing one is fetched from a
   * provider, and must not be while the import holds its locks.
   */
  prewarmBankRowSplit(
    userId: string,
    accountId: string,
    lines: readonly { transferAccountId: string | null }[],
    date: string,
  ): Promise<void> {
    return this.transactionsService.prewarmSplitTransferRates(
      userId,
      lines.flatMap(({ transferAccountId }) =>
        transferAccountId ? [{ transferAccountId }] : [],
      ),
      accountId,
      date,
    );
  }

  private changedConcurrently(): ConflictException {
    return new ConflictException(
      tr(
        "errors.scheduled.changedConcurrently",
        "The scheduled transaction changed during the operation. Reload it and retry.",
      ),
    );
  }

  /**
   * Record the one history entry of a posted occurrence, after the posting
   * committed (issue #2165): its undo removes what the posting wrote, releases
   * the claim and rewinds the schedule (`action-history/scheduled-posting-undo.ts`).
   */
  private recordPosted(
    userId: string,
    posting: { name: string; snapshot: ScheduledPostingSnapshot },
  ): Promise<unknown> {
    return this.actionHistoryService.record(userId, {
      entityType: SCHEDULED_POSTING_ENTITY_TYPE,
      entityId: posting.snapshot.scheduledTransactionId,
      action: SCHEDULED_POSTING_ACTION,
      afterData: { ...posting.snapshot },
      description: `Posted scheduled transaction "${posting.name}"`,
      descriptionKey: "postedScheduledTransaction",
      descriptionParams: { name: posting.name },
    });
  }

  /**
   * Rewrite an estimated schedule's stored `amount` to its next occurrence's
   * estimate, when that is known and differs. Only the snapshot column, and
   * only while the row is still estimated (CONC-008): no surface reads the
   * snapshot as a figure, but the Bill Payment History direction and the raw
   * `/due` rows do.
   */
  private async refreshEstimateSnapshot(
    userId: string,
    id: string,
  ): Promise<void> {
    const row = await this.findOne(userId, id);
    if (!row.amountIsEstimated) return;
    const snapshot = await this.estimatedSnapshot(
      userId,
      estimateBasisOf(row),
      ensureYMD(row.nextDueDate),
    );
    if (snapshot === null) return;
    // A foreign-currency bill's snapshot is its biller-currency figure as
    // well, under the same entry currency (issue #2458).
    const foreign =
      snapshot.originalAmount !== null && row.originalCurrencyCode !== null;
    if (
      sameNullableNumber(snapshot.amount, Number(row.amount)) &&
      (!foreign ||
        sameNullableNumber(snapshot.originalAmount, row.originalAmount))
    ) {
      return;
    }
    await withScopedDb(this.dataSource, (m) =>
      m.getRepository(ScheduledTransaction).update(
        foreign
          ? {
              id,
              userId,
              amountIsEstimated: true,
              originalCurrencyCode: row.originalCurrencyCode!,
            }
          : { id, userId, amountIsEstimated: true },
        foreign
          ? {
              amount: snapshot.amount,
              originalAmount: snapshot.originalAmount,
              ...(snapshot.exchangeRate !== null
                ? { exchangeRate: snapshot.exchangeRate }
                : {}),
            }
          : { amount: snapshot.amount },
      ),
    );
  }

  /**
   * Run a step that belongs after the posting transaction committed.
   *
   * A26-S08-02 / A26-M14: the money, the occurrence claim and the cursor advance
   * are already committed here, so a failure of the step must not be reported
   * as "not posted" (the cron's SCHEDULED_POST_FAILED alert, an HTTP error the
   * caller retries). It is logged and not rethrown. The loan template is
   * re-priced by the next posting's own re-resolution, and the transfer's
   * history and tags are best-effort.
   */
  private async afterPostCommit(
    id: string,
    step: string,
    fn: () => Promise<unknown>,
  ): Promise<void> {
    try {
      await fn();
    } catch (error) {
      this.logger.error(
        `Scheduled transaction ${id}: ${step} failed after the posting ` +
          "committed; the occurrence is posted and the step is left to the " +
          `next run: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * Name the transaction a claim's occurrence was paid by
   * (`docs/specs/loan-installment-settlement.md` section 5.2), in the same
   * transaction as the claim, once the create has returned the id. From here
   * on deleting that transaction releases the claim (`ON DELETE CASCADE`),
   * for every schedule, and a settlement rule reads the row as a posted bill
   * (`row_from_scheduled_posting`). An investment post records nothing: it
   * writes through the investment service, and nothing reads which of its
   * rows paid the occurrence.
   */
  private async recordClaimTransaction(
    m: EntityManager,
    claimId: string,
    transactionId: string,
  ): Promise<void> {
    await m.query(
      `UPDATE scheduled_transaction_postings SET transaction_id = $1 WHERE id = $2`,
      [transactionId, claimId],
    );
  }

  /**
   * Serialize this posting against anyone else moving the loan's ledger.
   *
   * The occurrence's interest is `debt(d) x rate`, and that debt is read from
   * the `transactions` table. The schedule row lock does not protect it: no
   * ledger writer takes that lock, so under READ COMMITTED a principal payment
   * can commit between this posting's debt `SELECT` and its own write, and the
   * split would be priced from a balance that was already stale when it was
   * written (`CONC-001`: a financial input is read under the lock that
   * authorizes the write, not merely inside the same transaction).
   *
   * `lockAccountsForBalanceWrite` is the existing primitive for exactly this --
   * every balance writer already takes it, so holding it from before the read
   * until commit forces a concurrent ledger write to queue behind this posting
   * rather than slip inside it. Both accounts are locked because both move:
   * the source pays and the loan receives. The primitive sorts, which is what
   * keeps two postings over the same pair deadlock-free.
   *
   * Returns the loan account id when there is one, so the caller can tell a
   * loan template from an ordinary split without asking again.
   */
  private async lockLoanLedgerForPricing(
    m: EntityManager,
    userId: string,
    sourceAccountId: string,
    splits: ScheduledTransactionSplit[],
  ): Promise<string | null> {
    const loanAccountId =
      await this.loanService.findLoanAccountFromSplits(splits);
    if (!loanAccountId) return null;
    await lockAccountsForBalanceWrite(
      m,
      [sourceAccountId, loanAccountId],
      userId,
    );
    return loanAccountId;
  }

  private async postInvestment(
    userId: string,
    scheduled: ScheduledTransaction,
    postDto: PostScheduledTransactionDto | undefined,
    postDate: string,
    storedOverride: ScheduledTransactionOverride | null,
    figures?: { totalAmount: number; exchangeRate: number },
  ): Promise<string> {
    const action = scheduled.investmentAction as InvestmentAction | null;
    if (!action) {
      throw new BadRequestException(
        tr(
          "errors.scheduled.missingInvestmentAction",
          "Scheduled investment transaction is missing an action",
        ),
      );
    }

    // Precedence for investment fields at post time: explicit postDto value
    // (one-time tweak entered in the Post dialog) > stored per-occurrence
    // override (saved on a future occurrence) > base scheduled transaction.
    const pickInvestmentValue = (
      inline: number | null | undefined,
      override: number | null | undefined,
      base: number | null | undefined,
    ): number | undefined => {
      if (inline !== undefined && inline !== null) return Number(inline);
      if (override !== undefined && override !== null) return Number(override);
      if (base !== undefined && base !== null) return Number(base);
      return undefined;
    };

    const quantity = pickInvestmentValue(
      postDto?.investmentQuantity,
      storedOverride?.investmentQuantity,
      scheduled.investmentQuantity,
    );

    const price = pickInvestmentValue(
      postDto?.investmentPrice,
      storedOverride?.investmentPrice,
      scheduled.investmentPrice,
    );

    const totalAmount = pickInvestmentValue(
      postDto?.investmentTotalAmount,
      storedOverride?.investmentTotalAmount,
      scheduled.investmentTotalAmount,
    );

    // The template's charge lines, read under the schedule's row lock the
    // posting holds, posted through the same `create` a manual entry goes
    // through (docs/specs/investment-charges.md 2.4): what the projection
    // reads as `investmentCommission` is their sum. An occurrence's dialogs
    // and overrides do not edit them (spec 7.4).
    const templateLines = await withScopedDb(this.dataSource, (m) =>
      loadScheduledChargeLines(m, userId, scheduled.id),
    );
    const charges = chargesToPost(
      action,
      templateLines,
      scheduled.investmentCommission,
    );
    const incomeCategoryId =
      actionTakesIncomeCategory(action) && scheduled.investmentIncomeCategoryId
        ? scheduled.investmentIncomeCategoryId
        : undefined;

    let exchangeRate =
      scheduled.investmentExchangeRate !== null &&
      scheduled.investmentExchangeRate !== undefined
        ? Number(scheduled.investmentExchangeRate)
        : undefined;

    // Issue #1167: a stored rate is only reused when its recorded currency pair
    // still matches the current settlement pair (security currency -> settlement
    // account currency). If the referenced security or account changed currency
    // since the rate was stored, the pair no longer matches, so drop the scalar
    // and let the posting resolver re-resolve a fresh rate for the current pair.
    // A rate with no recorded pair (a row written before this change) is unknown,
    // not current, so it is dropped and re-resolved too -- never trusted.
    if (
      exchangeRate !== undefined &&
      !(await this.effectiveAmounts.storedInvestmentRateIsCurrent(
        userId,
        scheduled.investmentExchangeRateFromCurrency,
        scheduled.investmentExchangeRateToCurrency,
        {
          accountId: scheduled.accountId,
          fundingAccountId: FUNDING_ACCOUNT_ACTIONS.has(action)
            ? scheduled.investmentFundingAccountId
            : null,
          securityId: scheduled.investmentSecurityId,
        },
      ))
    ) {
      exchangeRate = undefined;
    }

    const description =
      postDto?.description !== undefined
        ? postDto.description || undefined
        : scheduled.description || undefined;

    // Post-time overrides (inline > occurrence override > schedule) are another
    // write boundary that create/update validation does not cover, and internal
    // callers (cron, MCP) bypass the controller DTO. Revalidate the resolved
    // values before creating money, so an override cannot post a zero BUY
    // quantity or a negative dividend total (issue #1154 review). Amount-only
    // actions may express the total as quantity*price, so mirror that here.
    const effectiveAmountOnlyTotal =
      totalAmount !== undefined
        ? totalAmount
        : quantity !== undefined && price !== undefined
          ? quantity * price
          : undefined;
    this.validateInvestmentFields({
      investmentAction: action,
      investmentSecurityId: scheduled.investmentSecurityId,
      investmentQuantity: quantity,
      investmentPrice: price,
      investmentTotalAmount: effectiveAmountOnlyTotal,
      investmentExchangeRate: exchangeRate,
    });

    const dto: any = {
      accountId: scheduled.accountId,
      action,
      transactionDate: postDate,
      securityId: scheduled.investmentSecurityId || undefined,
      // Only a BUY/SELL settles through the funding account; for any other
      // action the cash belongs in the brokerage's linked cash account, so a
      // stale funding account left on the row is ignored rather than allowed to
      // misroute the money (issue #1154). This also repairs rows that were
      // already stored with a stale funding account before the write-path fix.
      fundingAccountId: FUNDING_ACCOUNT_ACTIONS.has(action)
        ? scheduled.investmentFundingAccountId || undefined
        : undefined,
      description,
    };
    if (charges !== undefined) dto.charges = charges;
    if (incomeCategoryId !== undefined) dto.incomeCategoryId = incomeCategoryId;

    if (QUANTITY_PRICE_ACTIONS.has(action)) {
      dto.quantity = quantity;
      dto.price = price;
      if (figures) dto.totalAmount = figures.totalAmount;
    } else if (QUANTITY_ONLY_ACTIONS.has(action)) {
      dto.quantity = quantity;
    } else if (AMOUNT_ONLY_ACTIONS.has(action)) {
      // InvestmentTransactionsService computes total_amount from price * quantity
      // for these amount-only actions; pass the desired total via price with
      // quantity=1 if no quantity/price is set, or honour the stored values.
      if (
        quantity !== undefined &&
        price !== undefined &&
        totalAmount === undefined
      ) {
        dto.quantity = quantity;
        dto.price = price;
      } else if (totalAmount !== undefined) {
        // The schedule's total is the deposit (spec 2.4): stated as the
        // executed total, so a distribution with charges posts that deposit
        // and its price becomes the gross, the total plus the charges
        // (`resolveInvestmentAmounts`). With no charges the two are the same.
        dto.quantity = 1;
        dto.price = totalAmount;
        dto.totalAmount = totalAmount;
      }
    }

    // Unlike the funding account above, the stored exchange rate is forwarded
    // for every action rather than gated on FUNDING_ACCOUNT_ACTIONS. That is
    // deliberate and asymmetric: a cross-currency DIVIDEND/INTEREST/CAPITAL_GAIN
    // legitimately settles at a rate, so it cannot simply be dropped for
    // non-BUY/SELL actions the way the funding account can. The rate is only
    // forwarded when its stored currency pair still matches the current
    // settlement pair -- the staleness check above already reset `exchangeRate`
    // to undefined otherwise, so a rate for a pair that no longer applies falls
    // through to fresh resolution in the posting resolver (issue #1167).
    if (figures) {
      dto.exchangeRate = figures.exchangeRate;
    } else if (exchangeRate !== undefined) {
      dto.exchangeRate = exchangeRate;
    }

    // The posting's own entry, after the commit, undoes the row.
    const created = await this.investmentTransactionsService.create(
      userId,
      dto,
      { recordHistory: false },
    );
    return created.id;
  }

  // Delegated override methods

  /**
   * The currency-pair provenance for each override investment split that carries
   * a rate (issue #1167), keyed by split index, decided through the one shared
   * rule (`decideSplitProvenance`). An override split settles in the parent's
   * account, whichever brokerage it trades in, exactly like an embedded
   * scheduled split. Only indices whose investment supplies a
   * rate get an entry; the rest re-resolve at posting.
   *
   * `source` is the rows the incoming splits may continue: the base scheduled
   * splits when creating an override (so an inherited stale scalar is not
   * re-blessed with the current pair, R9-F1), or the existing override's splits
   * when updating one.
   */
  private async buildOverrideInvestmentProvenance(
    userId: string,
    accountId: string,
    source: {
      byId: Map<
        string,
        { rate: number | null; from: string | null; to: string | null }
      >;
      byKey: Map<string, { from: string; to: string }>;
    },
    splits: OverrideSplitDto[] | null | undefined,
  ): Promise<Map<number, { from: string | null; to: string | null }>> {
    const provenance = new Map<
      number,
      { from: string | null; to: string | null }
    >();
    for (const [index, s] of (splits ?? []).entries()) {
      const inv = s.investment;
      if (inv?.exchangeRate === undefined || inv?.exchangeRate === null)
        continue;
      // A rate-carrying split with NO securityId must still get a server-decided
      // pair: the override split's pair travels in the client-supplied jsonb, so
      // skipping it left the client's echoed `exchangeRateFromCurrency`/`ToCurrency`
      // persisted verbatim -- the one write shape where provenance was
      // client-asserted rather than server-derived (issue #1167 review). The pair
      // is resolvable server-side (source = the account's currency for a
      // security-less action); `decideSplitProvenance` keys the value-carry by
      // security and so leaves a security-less new line unprovenanced, but a
      // sourceSplitId match still carries its recorded pair forward.
      const securityId = inv.securityId ?? null;
      const pair = await this.decideSplitProvenance(
        {
          sourceSplitId: s.sourceSplitId,
          rateExplicit: s.rateExplicit,
          securityId,
          rate: Number(inv.exchangeRate),
        },
        source,
        () => {
          const settlement = lineSettlementAccounts(
            accountId,
            inv.brokerageAccountId,
          );
          return this.investmentTransactionsService.resolveSettlementCurrencyPair(
            userId,
            settlement.accountId,
            settlement.fundingAccountId,
            securityId,
          );
        },
      );
      provenance.set(index, pair);
    }
    return provenance;
  }

  async createOverride(
    userId: string,
    scheduledTransactionId: string,
    createDto: CreateScheduledTransactionOverrideDto,
    /** An acting delegate writes it (INV-RULE-001); verified identity only. */
    options: { actorIsDelegate?: boolean } = {},
  ): Promise<ScheduledTransactionOverride> {
    const scheduled = await this.findOne(userId, scheduledTransactionId);
    // A new override inherits the base scheduled splits (their id, rate and
    // recorded pair), so decide provenance against them as the source: an
    // inherited unchanged rate keeps its base pair (incl. a stale one, caught at
    // posting) rather than being re-stamped with the current pair (issue #1167
    // R9-F1). A genuinely new or re-entered line still stamps the current pair.
    const investmentProvenance = await this.buildOverrideInvestmentProvenance(
      userId,
      scheduled.accountId,
      this.buildSplitProvenanceSource(scheduled.splits ?? []),
      createDto.splits,
    );
    return this.overrideService.createOverride(
      scheduledTransactionId,
      createDto,
      investmentProvenance,
      scheduled.currencyCode,
      { writtenByDelegate: options.actorIsDelegate },
    );
  }

  async findOverrides(
    userId: string,
    scheduledTransactionId: string,
  ): Promise<ScheduledTransactionOverride[]> {
    await this.findOne(userId, scheduledTransactionId);
    return this.overrideService.findOverrides(scheduledTransactionId);
  }

  async findOverride(
    userId: string,
    scheduledTransactionId: string,
    overrideId: string,
  ): Promise<ScheduledTransactionOverride> {
    await this.findOne(userId, scheduledTransactionId);
    return this.overrideService.findOverride(
      scheduledTransactionId,
      overrideId,
    );
  }

  async findOverrideByDate(
    userId: string,
    scheduledTransactionId: string,
    date: string,
  ): Promise<ScheduledTransactionOverride | null> {
    await this.findOne(userId, scheduledTransactionId);
    return this.overrideService.findOverrideByDate(
      scheduledTransactionId,
      date,
    );
  }

  async updateOverride(
    userId: string,
    scheduledTransactionId: string,
    overrideId: string,
    updateDto: UpdateScheduledTransactionOverrideDto,
    /**
     * Who edits it: an acting delegate marks it, the owner clears it,
     * undefined (an internal write) leaves it (INV-RULE-001).
     */
    options: { actorIsDelegate?: boolean } = {},
  ): Promise<ScheduledTransactionOverride> {
    const scheduled = await this.findOne(userId, scheduledTransactionId);
    // Provenance belongs to the rate+pair tuple (issue #1167 re-review). A resent
    // *unchanged* override split rate carries the pair the existing override
    // recorded forward (still-valid rates keep working, since-stale ones are
    // caught at posting). A *changed* rate (re-entered for the new pair) or a new
    // security stamps the current pair -- never the old one, which would reject a
    // rate the user just entered.
    const existing = await this.overrideService.findOverride(
      scheduledTransactionId,
      overrideId,
    );
    // Decide each split's FX provenance against the *existing* override's splits
    // as the source, through the one shared rule (issue #1167 R9).
    const investmentProvenance = await this.buildOverrideInvestmentProvenance(
      userId,
      scheduled.accountId,
      this.buildOverrideProvenanceSource(existing.splits),
      updateDto.splits,
    );
    return this.overrideService.updateOverride(
      scheduledTransactionId,
      overrideId,
      updateDto,
      investmentProvenance,
      scheduled.currencyCode,
      { writtenByDelegate: options.actorIsDelegate },
    );
  }

  async removeOverride(
    userId: string,
    scheduledTransactionId: string,
    overrideId: string,
  ): Promise<void> {
    await this.findOne(userId, scheduledTransactionId);
    return this.overrideService.removeOverride(
      scheduledTransactionId,
      overrideId,
    );
  }

  async removeAllOverrides(
    userId: string,
    scheduledTransactionId: string,
  ): Promise<number> {
    await this.findOne(userId, scheduledTransactionId);
    return this.overrideService.removeAllOverrides(scheduledTransactionId);
  }

  async hasOverrides(
    userId: string,
    scheduledTransactionId: string,
  ): Promise<{ hasOverrides: boolean; count: number }> {
    await this.findOne(userId, scheduledTransactionId);
    return this.overrideService.hasOverrides(scheduledTransactionId);
  }

  async recalculateLoanPaymentSplits(
    scheduledTransactionId: string,
  ): Promise<void> {
    return this.loanService.recalculateLoanPaymentSplits(
      scheduledTransactionId,
    );
  }

  /** See `ScheduledTransactionLoanService.repriceLoanTemplate`. */
  async repriceLoanTemplate(scheduledTransactionId: string): Promise<void> {
    return this.loanService.repriceLoanTemplate(scheduledTransactionId);
  }

  async getLoanProjectionAnchor(
    userId: string,
    loanAccountId: string,
  ): Promise<{ nextDueDate: string | null; debt: number | null }> {
    return this.loanService.getLoanProjectionAnchor(userId, loanAccountId);
  }

  /** See `ScheduledTransactionLoanService.projectLoanOccurrences`. */
  async projectLoanOccurrences(
    userId: string,
    scheduledTransactionId: string,
    count: number,
  ): Promise<LoanOccurrencesProjection> {
    return this.loanService.projectLoanOccurrences(
      userId,
      scheduledTransactionId,
      count,
    );
  }
}

/**
 * What ONE occurrence is, for a model reading the list.
 *
 * The direction comes from the occurrence (`directionAmount`), never from the
 * schedule's stored amount: a mixed-sign split parent's effective amount can sit
 * on the other side of zero from its snapshot, and reading the snapshot reported
 * a re-priced inflow as a bill (see `ScheduledOccurrenceService`).
 */
function classifyScheduledKind(
  occurrence: ResolvedScheduledOccurrence,
): LlmScheduledKind {
  const row = occurrence.schedule;
  if (row.isTransfer) return "transfer";
  if (row.isInvestment) return "investment";
  // A split made only of transfer lines moves money between the user's own
  // accounts: a transfer, never a bill of 0.
  if (
    occurrence.transferLines.length > 0 &&
    nonTransferAmount(occurrence) === 0
  ) {
    return "transfer";
  }
  if (occurrence.directionAmount === null) return "unknown";
  return occurrence.directionAmount < 0 ? "bill" : "deposit";
}

function daysBetweenYMD(fromYMD: string, toYMD: string): number {
  const from = new Date(`${fromYMD}T00:00:00.000Z`).getTime();
  const to = new Date(`${toYMD}T00:00:00.000Z`).getTime();
  return Math.round((to - from) / (1000 * 60 * 60 * 24));
}

/**
 * One occurrence, as the AI Assistant and MCP publish it.
 *
 * `nextDueDate` is the occurrence's own due date -- the moved date when an
 * override moved it, not the recurrence slot it replaced. A schedule whose next
 * occurrence was pushed a week out used to be announced on the original date and
 * priced from the template, which is two wrong answers about one bill.
 */
function toLlmScheduledItem(
  occurrence: ResolvedScheduledOccurrence,
  todayYMDStr: string,
): LlmScheduledItem {
  const row = occurrence.schedule;
  return {
    id: row.id,
    name: row.name,
    accountId: row.accountId,
    accountName: row.account?.name ?? "",
    payeeName: row.payee?.name ?? row.payeeName ?? null,
    categoryName: row.category?.name ?? null,
    amount: occurrence.amount,
    amountComplete: occurrence.complete,
    amountEstimated: occurrence.estimated,
    estimateStatus: occurrence.estimateStatus,
    currency: occurrence.currencyCode,
    frequency: row.frequency,
    ...(row.frequency === "CUSTOM"
      ? {
          customSchedule: describeCustomRecurrenceForModel(
            row.customRecurrence,
          ),
        }
      : {}),
    nextDueDate: occurrence.dueDate,
    daysUntilDue: daysBetweenYMD(todayYMDStr, occurrence.dueDate),
    isActive: row.isActive,
    autoPost: row.autoPost,
    occurrenceAutoPosts: occurrence.autoPosts,
    kind: classifyScheduledKind(occurrence),
    description: row.description ?? null,
  };
}

/**
 * Every account an occurrence touches: its source and the destination of a
 * transfer (the row's own, or a split line's). A transfer is two legs, so an
 * account filter must match either (INV-TRANSFER-001).
 */
function occurrenceAccountIds(
  occurrence: ResolvedScheduledOccurrence,
): string[] {
  const row = occurrence.schedule;
  return [
    row.accountId,
    ...(row.isTransfer && row.transferAccountId ? [row.transferAccountId] : []),
    ...occurrence.transferLines.map((l) => l.transferAccountId),
  ];
}

function matchesScheduledFilter(
  item: LlmScheduledItem,
  filter: LlmScheduledFilter,
  accountIds: readonly string[] = [item.accountId],
): boolean {
  if (filter.kind && filter.kind !== "all" && item.kind !== filter.kind) {
    return false;
  }
  if (filter.isActive !== undefined && item.isActive !== filter.isActive) {
    return false;
  }
  if (
    filter.accountIds &&
    filter.accountIds.length > 0 &&
    // Only a pure transfer is also the destination's row: a mixed split is a
    // bill of its source account, whose total a destination match would
    // overstate (its transfer line is not the destination's spending).
    !filter.accountIds.some((id) =>
      (item.kind === "transfer" ? accountIds : [item.accountId]).includes(id),
    )
  ) {
    return false;
  }
  return true;
}
