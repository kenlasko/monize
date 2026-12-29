import type { CategoryType } from '@/lib/category-type';
export type BudgetType = 'MONTHLY' | 'ANNUAL' | 'PAY_PERIOD';
export type BudgetStrategy = 'FIXED' | 'ROLLOVER' | 'ZERO_BASED' | 'FIFTY_THIRTY_TWENTY' | 'BUCKET';
export type RolloverType = 'NONE' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';
export type CategoryGroup = 'NEED' | 'WANT' | 'SAVING';
export type PeriodStatus = 'OPEN' | 'CLOSED' | 'PROJECTED';
export type BudgetProfile = 'COMFORTABLE' | 'ON_TRACK' | 'AGGRESSIVE';
export type BudgetBucketTargetType = 'PERCENT' | 'AMOUNT';
export type BudgetBucketIncomeSource = 'ACTUAL' | 'BASE_INCOME' | 'INCOME_LINES' | 'NONE';

export interface BudgetConfig {
  includeTransfers?: boolean;
  excludedAccountIds?: string[];
  /** Transfers in from the excluded accounts count as income (issue #2141). */
  transfersInAsIncome?: boolean;
  fiscalYearStart?: number;
  payFrequency?: 'WEEKLY' | 'BIWEEKLY' | 'SEMIMONTHLY' | 'MONTHLY';
  payDayOfMonth?: number;
  alertDefaults?: {
    warnAt?: number;
    criticalAt?: number;
  };
}

export interface Budget {
  id: string;
  userId: string;
  name: string;
  description: string | null;
  budgetType: BudgetType;
  periodStart: string;
  periodEnd: string | null;
  baseIncome: number | null;
  incomeLinked: boolean;
  strategy: BudgetStrategy;
  isActive: boolean;
  currencyCode: string;
  config: BudgetConfig;
  categories: BudgetCategory[];
  /** Present on the budget read; only a Bucket budget has any. */
  buckets?: BudgetBucket[];
  createdAt: string;
  updatedAt: string;
}

/** One named pot of a Bucket-strategy budget. */
export interface BudgetBucket {
  id: string;
  budgetId: string;
  name: string;
  targetType: BudgetBucketTargetType;
  /** A percent of bucket income (PERCENT) or an amount per period (AMOUNT). */
  targetValue: number;
  carryOver: boolean;
  carryCap: number | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateBudgetBucketData {
  name: string;
  targetType: BudgetBucketTargetType;
  targetValue: number;
  carryOver?: boolean;
  carryCap?: number;
  sortOrder?: number;
}

export interface UpdateBudgetBucketData {
  name?: string;
  targetType?: BudgetBucketTargetType;
  targetValue?: number;
  carryOver?: boolean;
  /** `null` clears the cap. */
  carryCap?: number | null;
  sortOrder?: number;
}

/** One bucket in `GET /budgets/:id/reports/bucket-status`. */
export interface BudgetBucketStatus {
  bucketId: string;
  name: string;
  targetType: BudgetBucketTargetType;
  targetValue: number;
  carryOver: boolean;
  carryCap: number | null;
  /** `null` when a PERCENT target meets an unknown income. */
  allocated: number | null;
  carriedIn: number;
  planned: number;
  spent: number;
  /** `null` when `allocated` is. */
  available: number | null;
  /** `null` when `allocated` is. */
  percentUsed: number | null;
  lineCount: number;
}

export interface BudgetBucketStatusResult {
  periodStart: string;
  periodEnd: string;
  currencyCode: string;
  /** `null` when unknown. */
  income: number | null;
  incomeSource: BudgetBucketIncomeSource;
  /** `null` when any bucket's allocation is unknown; see `knownAllocated`. */
  totalAllocated: number | null;
  /** The partial sum of the known allocations, always a number. */
  knownAllocated: number;
  /** `null` when income or `totalAllocated` is. */
  unallocated: number | null;
  buckets: BudgetBucketStatus[];
  unassigned: { planned: number; spent: number; lineCount: number };
}

/** One bucket's row in a budget period (carry received, figures frozen at close). */
export interface BudgetPeriodBucket {
  id: string;
  budgetPeriodId: string;
  /** `null` once the bucket is deleted. */
  bucketId: string | null;
  bucketName: string;
  targetType: BudgetBucketTargetType;
  targetValue: number;
  incomeBasis: number | null;
  allocatedAmount: number | null;
  carryIn: number;
  actualAmount: number;
  carryOut: number;
  createdAt: string;
  updatedAt: string;
}

export interface BudgetCategory {
  id: string;
  budgetId: string;
  categoryId: string | null;
  category: {
    id: string;
    name: string;
    categoryType: CategoryType;
    parentId?: string | null;
    parent?: { id: string; name: string } | null;
  } | null;
  bucketId: string | null;
  transferAccountId: string | null;
  transferAccount: {
    id: string;
    name: string;
    accountType: string;
  } | null;
  isTransfer: boolean;
  categoryGroup: CategoryGroup | null;
  /**
   * The group the line counts in: its own `categoryGroup`, else the group its
   * category's Mark as names (`null` when neither). Read this, never the raw
   * `categoryGroup`, to bucket a line.
   */
  effectiveCategoryGroup: CategoryGroup | null;
  amount: number;
  isIncome: boolean;
  rolloverType: RolloverType;
  rolloverCap: number | null;
  flexGroup: string | null;
  alertWarnPercent: number;
  alertCriticalPercent: number;
  notes: string | null;
  sortOrder: number;
  /**
   * The line also counts every subcategory no closer line covers
   * (docs/specs/budget-subcategory-rollup.md). Always false on a transfer line.
   */
  includeSubcategories?: boolean;
  /**
   * The budget's float line: no category, it counts the spending no other
   * line counts (docs/specs/budget-float-line.md). At most one per budget.
   */
  isFloat?: boolean;
  /**
   * The line's planned amount for individual months
   * (docs/specs/budget-monthly-plan.md); a month with none plans `amount`.
   * Read through `lineMonthAmount` (`lib/budget-plan.ts`).
   */
  monthAmounts?: BudgetCategoryMonth[];
  createdAt: string;
  updatedAt: string;
}

/** One month's planned amount of a budget line. */
export interface BudgetCategoryMonth {
  id: string;
  budgetCategoryId: string;
  /** The first day of the month, `YYYY-MM-01`. */
  month: string;
  amount: number;
}

/** One cell of the annual plan to write; `amount: null` clears the month. */
export interface BudgetPlanCell {
  budgetCategoryId: string;
  /** `YYYY-MM`. */
  month: string;
  amount: number | null;
}

/** A figure of the annual Budget vs Actual report. */
export interface AnnualReportCell {
  budgeted: number;
  /** `null` while a row in it had no exchange rate; `knownActual` is the converted part. */
  actual: number | null;
  knownActual: number;
  /** Actual less budget; `null` while the actual or the plan is unknown. */
  variance: number | null;
  missingRatePairs?: string[];
  /**
   * `false` while the plan derives from income with a row that had no rate
   * (an income-linked line): `budgeted` is then the known part. Read as `=== false`.
   */
  budgetedComplete?: false;
  budgetedMissingRatePairs?: string[];
}

export type AnnualReportRowKind = 'line' | 'group' | 'outsideTransferIncome';

export interface AnnualReportRow {
  key: string;
  kind: AnnualReportRowKind;
  budgetCategoryId: string | null;
  categoryId: string | null;
  /** The category's or the transfer account's own name; the float and the outside row are named by the client. */
  name: string;
  isFloat?: true;
  isTransfer?: true;
  transferAccountId?: string | null;
  ownLineOfGroup?: true;
  includeSubcategories?: true;
  months: AnnualReportCell[];
  total: AnnualReportCell;
  ytd: AnnualReportCell | null;
  children: AnnualReportRow[];
}

export interface AnnualReportSection {
  rows: AnnualReportRow[];
  months: AnnualReportCell[];
  total: AnnualReportCell;
  ytd: AnnualReportCell | null;
}

/** `GET /budgets/:id/reports/annual`. */
export interface BudgetAnnualReport {
  budgetId: string;
  year: number;
  currencyCode: string;
  /** The twelve months, `YYYY-MM`. */
  months: string[];
  /** The last month the year-to-date figures cover; `null` for a future year. */
  ytdThrough: string | null;
  income: AnnualReportSection;
  expense: AnnualReportSection;
  net: { months: AnnualReportCell[]; total: AnnualReportCell; ytd: AnnualReportCell | null };
  valuationComplete: boolean;
  missingRatePairs: string[];
}

export interface BudgetPeriod {
  id: string;
  budgetId: string;
  periodStart: string;
  periodEnd: string;
  /** Total Budget Funding, frozen at the close. */
  actualIncome: number;
  /**
   * The Transfer Funding part of `actualIncome`, frozen at the close; `null`
   * for an open period and one closed before it was recorded (unknown).
   */
  transferFunding?: number | string | null;
  /** Actual Income, `actualIncome` less `transferFunding`; `null` with it. */
  categoryIncome?: number | null;
  actualExpenses: number;
  totalBudgeted: number;
  status: PeriodStatus;
  periodCategories?: BudgetPeriodCategory[];
  periodBuckets?: BudgetPeriodBucket[];
  createdAt: string;
  updatedAt: string;
}

export interface BudgetPeriodCategory {
  id: string;
  budgetPeriodId: string;
  budgetCategoryId: string;
  categoryId: string | null;
  budgetedAmount: number;
  rolloverIn: number;
  actualAmount: number;
  effectiveBudget: number;
  rolloverOut: number;
  budgetCategory?: BudgetCategory;
  category?: {
    id: string;
    name: string;
    categoryType: CategoryType;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryAnalysis {
  categoryId: string;
  categoryName: string;
  isIncome: boolean;
  /** A `transfer` suggestion is a Transfer category's outgoing line. */
  categoryType?: CategoryType;
  average: number;
  median: number;
  p25: number;
  p75: number;
  min: number;
  max: number;
  stdDev: number;
  monthlyAmounts: number[];
  monthlyOccurrences: number;
  isFixed: boolean;
  seasonalMonths: number[];
  suggested: number;
  /** The category's parent; `null` for a top-level category. */
  parentId?: string | null;
  /**
   * Expense categories only: the mean monthly spending net of refunds, as the
   * float counts it. `average` is outflows only.
   */
  netAverage?: number;
  /** The group the category's Mark as names (`null` when none): what a line starts on. */
  effectiveCategoryGroup?: CategoryGroup | null;
}

/**
 * A category with analysed subcategories as one line that includes them: its
 * own history and each analysed descendant's, summed month by month.
 */
export interface CategoryRollupAnalysis extends CategoryAnalysis {
  /** The analysed descendants the line folds in, at any depth. */
  subcategoryIds: string[];
}

export interface TransferAnalysis {
  accountId: string;
  accountName: string;
  accountType: string;
  average: number;
  median: number;
  p25: number;
  p75: number;
  min: number;
  max: number;
  stdDev: number;
  monthlyAmounts: number[];
  monthlyOccurrences: number;
  isFixed: boolean;
  seasonalMonths: number[];
  suggested: number;
}

export interface GenerateBudgetRequest {
  analysisMonths: 3 | 6 | 12;
  strategy?: BudgetStrategy;
  profile?: BudgetProfile;
}

export interface GenerateBudgetResponse {
  categories: CategoryAnalysis[];
  /**
   * The monthly outflows with no category, for the suggested float amount;
   * absent when the analysis was skipped.
   */
  uncategorizedOutflows?: Pick<CategoryAnalysis, 'average' | 'median' | 'monthlyAmounts'>;
  /** One per category with analysed subcategories (issue #2910). */
  rollups?: CategoryRollupAnalysis[];
  transfers: TransferAnalysis[];
  /** Per source account, the monthly net of the transfers in from it. */
  incomeTransfers: TransferAnalysis[];
  estimatedMonthlyIncome: number;
  totalBudgeted: number;
  totalTransfers: number;
  projectedMonthlySavings: number;
  analysisWindow: {
    startDate: string;
    endDate: string;
    months: number;
  };
}

export interface ApplyBudgetCategoryData {
  categoryId?: string;
  transferAccountId?: string;
  isTransfer?: boolean;
  amount: number;
  isIncome?: boolean;
  categoryGroup?: CategoryGroup;
  rolloverType?: RolloverType;
  rolloverCap?: number;
  flexGroup?: string;
  alertWarnPercent?: number;
  alertCriticalPercent?: number;
  notes?: string;
  sortOrder?: number;
  /** Names a bucket of the request's `buckets` by its `key`. */
  bucketKey?: string;
  /** Also count every subcategory no closer line covers. */
  includeSubcategories?: boolean;
}

/** A bucket in a wizard apply; `key` is client-chosen, unique in the request. */
export interface ApplyBudgetBucketData extends CreateBudgetBucketData {
  key: string;
}

export interface ApplyGeneratedBudgetData {
  name: string;
  description?: string;
  budgetType?: BudgetType;
  periodStart: string;
  periodEnd?: string;
  baseIncome?: number;
  incomeLinked?: boolean;
  strategy?: BudgetStrategy;
  currencyCode: string;
  config?: Record<string, unknown>;
  categories: ApplyBudgetCategoryData[];
  buckets?: ApplyBudgetBucketData[];
  /** The wizard draft the budget comes from, deleted with its creation. */
  draft?: { id: string; revision: number };
  /** The budget's float line, written in the same apply. */
  float?: CreateFloatLineData;
}

export interface CreateBudgetData {
  name: string;
  description?: string;
  budgetType?: BudgetType;
  periodStart: string;
  periodEnd?: string;
  baseIncome?: number;
  incomeLinked?: boolean;
  strategy?: BudgetStrategy;
  currencyCode: string;
  config?: Record<string, unknown>;
}

/** A cleared optional field is sent as `null`; an absent key means "unchanged". */
export interface UpdateBudgetData
  extends Partial<Omit<CreateBudgetData, 'description' | 'baseIncome'>> {
  description?: string | null;
  baseIncome?: number | null;
}

export interface CreateBudgetCategoryData {
  categoryId: string;
  categoryGroup?: CategoryGroup;
  amount: number;
  isIncome?: boolean;
  rolloverType?: RolloverType;
  rolloverCap?: number;
  flexGroup?: string;
  alertWarnPercent?: number;
  alertCriticalPercent?: number;
  notes?: string;
  sortOrder?: number;
  /** A bucket UUID, or `null` to unassign. */
  bucketId?: string | null;
  /** Also count every subcategory no closer line covers. */
  includeSubcategories?: boolean;
}

export interface UpdateBudgetCategoryData
  extends Partial<
    Omit<CreateBudgetCategoryData, 'categoryGroup' | 'rolloverCap' | 'flexGroup' | 'notes'>
  > {
  categoryGroup?: CategoryGroup | null;
  rolloverCap?: number | null;
  flexGroup?: string | null;
  notes?: string | null;
}

/** The budget's float line: an amount for the spending no other line counts. */
export interface CreateFloatLineData {
  amount: number;
  rolloverType?: RolloverType;
  rolloverCap?: number;
  alertWarnPercent?: number;
  alertCriticalPercent?: number;
  notes?: string;
}

/** Where the float went: one category's share of the float's actual. */
export interface FloatBreakdownRow {
  /** `null`: uncategorized outflows. */
  categoryId: string | null;
  /** "Parent: Child"; `null` with `categoryId`. */
  categoryName: string | null;
  /** `null`: a row had no exchange rate, so the figure is unknown, not small. */
  spent: number | null;
  /** The converted part of an unknown `spent`. */
  knownSpent?: number;
  /** The pairs with no rate behind an unknown `spent`. */
  missingRatePairs?: string[];
}

/** A line counting transfers in from `transferAccountId` as income. */
export interface CreateTransferIncomeLineData {
  transferAccountId: string;
  amount: number;
  rolloverType?: RolloverType;
  notes?: string;
}

export interface CategoryBreakdown {
  /**
   * The categorized fees and taxes on trades inside `spent`, also inside a
   * cost basis or a realized gain (INV-CHARGE-006). Absent when the line's
   * category received none; null while unknown.
   */
  tradingCharges?: number | null;
  budgetCategoryId: string;
  categoryId: string | null;
  categoryName: string;
  /** `spent` also counts the subcategories no closer line covers. */
  includeSubcategories?: boolean;
  /** The float line; `categoryName` is then the server's English name. */
  isFloat?: boolean;
  /** The float's actual by category, largest first; on the float line only. */
  floatBreakdown?: FloatBreakdownRow[];
  /** Uncategorized deposits left out of the float; on the float line only. */
  floatSkippedInflows?: number;
  budgeted: number;
  spent: number;
  remaining: number;
  percentUsed: number;
  isIncome: boolean;
  /** A transfer line: savings out, or transfer income when `isIncome`. */
  isTransfer: boolean;
  /**
   * An income line whose actual is Transfer Funding: a transfer income line or
   * one on a Transfer category. Absent is no information.
   */
  isTransferFunding?: boolean;
  percentage: number | null;
  /**
   * Provisional transfer legs (an imported estimate) inside `spent`; 0 on a
   * category line. Absent is no information.
   */
  provisionalCount?: number;
  /**
   * `false`: a row had no exchange rate to the budget currency, so `spent` is
   * the converted part only. Read as `=== false`; absent is no information.
   */
  valuationComplete?: boolean;
  /**
   * `false` on a percentage line of an income-linked budget whose income had a
   * row with no rate: `budgeted` derives from the converted part of that income.
   */
  budgetedComplete?: boolean;
  /** `"JPY->CAD"` for each pair with no rate behind this line's own `spent`. */
  missingRatePairs?: string[];
  /** The income's pairs behind an unknown `budgeted` (`budgetedComplete === false`). */
  budgetedMissingRatePairs?: string[];
}

export interface BudgetSummary {
  budget: Budget;
  totalBudgeted: number;
  /** `null` while `valuationComplete` is `false`: the figure is unknown, not small. */
  totalSpent: number | null;
  /** The converted part of the spending; the total only when `valuationComplete`. */
  knownTotalSpent?: number;
  /** Read as `=== false`; absent is no information. */
  valuationComplete?: boolean;
  /** `"JPY->CAD"` for each pair with no rate behind the withheld totals. */
  missingRatePairs?: string[];
  /**
   * `false` when an income-linked budget's income had a row with no rate:
   * `totalBudgeted` derives from its converted part. Read as `=== false`.
   */
  budgetedComplete?: boolean;
  budgetedMissingRatePairs?: string[];
  /** The pairs behind an unknown income total or an unknown budget. */
  incomeMissingRatePairs?: string[];
  /**
   * Total Budget Funding; `null` while an income row had no exchange rate
   * (`knownTotalIncome` is the converted part). `categoryIncome` and
   * `transferFunding` are `null` on the same ground.
   */
  totalIncome: number | null;
  knownTotalIncome?: number;
  remaining: number | null;
  percentUsed: number | null;
  incomeLinked: boolean;
  actualIncome: number | null;
  /**
   * Actual Income: the income lines on an Income or Expense category. With
   * `transferFunding` it makes `totalIncome`, Total Budget Funding
   * (docs/specs/transfer-categories.md section 6.2).
   */
  categoryIncome: number | null;
  knownCategoryIncome?: number;
  /**
   * Transfer Funding: transfer income lines, income lines on a Transfer
   * category and `outsideTransferIncome`. Never income.
   */
  transferFunding: number | null;
  knownTransferFunding?: number;
  /**
   * Income from transfers in from the excluded accounts (`transfersInAsIncome`),
   * included in `totalIncome`; `0` with the option off.
   */
  outsideTransferIncome: number;
  categoryBreakdown: CategoryBreakdown[];
  /**
   * Provisional transfer legs (an imported estimate) inside the transfer
   * lines' actuals and `outsideTransferIncome`, each counted once. The figures
   * include them; absent is no information.
   */
  provisionalCount?: number;
  /** The current period the figures were read for (not the budget's start). */
  periodStart: string;
  periodEnd: string;
}

export interface UpcomingBill {
  id: string;
  name: string;
  /**
   * What this occurrence would cost today, as a positive magnitude, from the
   * server's effective-amount contract. `null` when it cannot be determined --
   * never the persisted snapshot (issue #1247). This is the part that counts
   * toward the budget; a row prints `amountDue`.
   */
  amount: number | null;
  /**
   * The whole occurrence, as a positive magnitude: what is DUE, as the bills
   * page prints it. `null` when unknown. A split's untracked transfer lines are
   * in it and not in `amount`.
   */
  amountDue: number | null;
  /** A schedule left at 0 because the amount is not known until it arrives (issue #1124). */
  isReminder: boolean;
  /**
   * The currency `amount` is in -- the occurrence's own settlement currency,
   * which need not be the budget's. Half of what the amount means: formatting a
   * figure without it prints a CAD bill under a USD symbol.
   */
  currencyCode: string;
  amountComplete: boolean;
  dueDate: string;
  categoryId: string | null;
}

export interface BudgetVelocity {
  dailyBurnRate: number | null;
  projectedTotal: number | null;
  budgetTotal: number;
  projectedVariance: number | null;
  /** `null` when `trulyAvailable` is unknown -- it is derived from it. */
  safeDailySpend: number | null;
  daysElapsed: number;
  daysRemaining: number;
  totalDays: number;
  currentSpent: number;
  projectionMissingRatePairs?: string[];
  paceStatus: 'under' | 'on_track' | 'over' | null;
  upcomingBills: UpcomingBill[];
  /**
   * `null` when any upcoming bill's current amount is unknown (issue #1247):
   * `knownUpcomingBillsSubtotal` then holds what did resolve, and
   * `upcomingBillsComplete` is false. Render the null as unavailable; a
   * `?? 0` here is the defect this field exists to prevent.
   */
  totalUpcomingBills: number | null;
  knownUpcomingBillsSubtotal: number;
  upcomingBillsComplete: boolean;
  /**
   * The currency pairs a bill could not be converted through, so a withheld
   * total can say why. Empty when the shortfall was an occurrence with no
   * resolvable amount at all -- that one has no pair to name.
   */
  upcomingBillsMissingRates: string[];
  /** `null` when the upcoming-bills total or the period's spending is unknown. */
  trulyAvailable: number | null;
  /**
   * `false` when a row had no exchange rate to the budget currency, so the
   * spending is unknown and `trulyAvailable` / `safeDailySpend` are `null`.
   * Read as `=== false`; absent is no information.
   */
  spendingComplete?: boolean;
  /** The pairs with no rate behind unknown spending. */
  spendingMissingRatePairs?: string[];
  /**
   * `false` when the budget derives from income with no exchange rate:
   * `budgetTotal` is unknown, so `trulyAvailable`, `safeDailySpend`,
   * `projectedVariance` and `paceStatus` are `null`. Read as `=== false`.
   */
  budgetedComplete?: boolean;
  /** The income's pairs behind an unknown budget. */
  budgetedMissingRatePairs?: string[];
}

// --- Report Types ---

/**
 * Whether a trend point's `actual` is the whole figure. `false` when a row of
 * a live month had no exchange rate to the budget's currency: `actual` is then
 * the converted part and `missingRatePairs` names what to add. Absent on a
 * closed period, whose stored figure carries no completeness either way; read
 * it as `=== false` (`trendPartialPairs`).
 */
export interface TrendPointCompleteness {
  valuationComplete?: boolean;
  /** `"JPY->CAD"` for each pair with no rate behind a partial figure. */
  missingRatePairs?: string[];
}

export interface BudgetTrendPoint {
  monthKey: string;
  budgeted: number;
  actual: number;
  variance: number;
  percentUsed: number;
  /** See `TrendPointCompleteness`. */
  valuationComplete?: boolean;
  missingRatePairs?: string[];
}

export interface CategoryTrendDataPoint {
  monthKey: string;
  budgeted: number;
  actual: number;
  variance: number;
  percentUsed: number;
  /** See `TrendPointCompleteness`. */
  valuationComplete?: boolean;
  missingRatePairs?: string[];
}

export interface CategoryTrendSeries {
  categoryId: string;
  categoryName: string;
  data: CategoryTrendDataPoint[];
}

export interface HealthScoreBreakdown {
  baseScore: number;
  overBudgetDeductions: number;
  underBudgetBonus: number;
  trendBonus: number;
  essentialWeightPenalty: number;
}

export interface HealthScoreCategoryDetail {
  categoryId: string;
  categoryName: string;
  percentUsed: number;
  impact: number;
  categoryGroup: string | null;
  /** The group the line counts in (its own, else its category's mark). */
  effectiveCategoryGroup?: CategoryGroup | null;
  /** The float line; `categoryName` is then the server's English name. */
  isFloat?: boolean;
}

export interface HealthScoreResult {
  /** `null` while spending is partial (a row had no exchange rate). */
  score: number | null;
  label: string | null;
  valuationComplete?: boolean;
  missingRatePairs?: string[];
  /** `false` when nothing was budgeted in the period asked for: no score to give. */
  budgetedInPeriod?: boolean;
  breakdown: HealthScoreBreakdown;
  categoryScores: HealthScoreCategoryDetail[];
}

export interface SeasonalMonthlyAverage {
  month: number;
  monthName: string;
  average: number;
}

export interface SeasonalPattern {
  categoryId: string;
  categoryName: string;
  monthlyAverages: SeasonalMonthlyAverage[];
  highMonths: number[];
  typicalMonthlySpend: number;
}

export interface FlexGroupCategory {
  categoryId: string;
  categoryName: string;
  budgeted: number;
  spent: number;
  percentUsed: number;
  valuationComplete?: boolean;
  budgetedComplete?: boolean;
  missingRatePairs?: string[];
}

export interface FlexGroupStatus {
  groupName: string;
  totalBudgeted: number;
  /** `null` when a member line had a row with no exchange rate. */
  totalSpent: number | null;
  knownTotalSpent?: number;
  /** `null` while `totalSpent` is unknown or the budget derives from income with no rate. */
  remaining: number | null;
  percentUsed: number | null;
  valuationComplete?: boolean;
  budgetedComplete?: boolean;
  /** `"JPY->CAD"` for each pair behind the withheld figures. */
  missingRatePairs?: string[];
  categories: FlexGroupCategory[];
}

// Dashboard widget types
export interface DashboardBudgetSummary {
  budgetId: string;
  budgetName: string;
  totalBudgeted: number;
  /** `null` while `valuationComplete` is `false`: the figure is unknown, not small. */
  totalSpent: number | null;
  knownTotalSpent?: number;
  remaining: number | null;
  percentUsed: number | null;
  valuationComplete?: boolean;
  missingRatePairs?: string[];
  /** `false`: `totalBudgeted` derives from income with no rate. Read as `=== false`. */
  budgetedComplete?: boolean;
  budgetedMissingRatePairs?: string[];
  /** `null` when `remaining` is unknown. */
  safeDailySpend: number | null;
  daysRemaining: number;
  /** Complete lines only; an incomplete line cannot be ranked. */
  topCategories: Array<{
    categoryName: string;
    budgeted: number;
    spent: number;
    remaining: number;
    percentUsed: number;
    /** The float line; `categoryName` is then the server's English name. */
    isFloat?: boolean;
  }>;
  /** Lines with a row that had no rate; `knownSpent` is their converted part. */
  incompleteCategories?: Array<{
    budgetCategoryId: string;
    categoryName: string;
    budgeted: number;
    knownSpent: number;
    missingRatePairs: string[];
    isFloat?: boolean;
  }>;
}

// Transaction list budget context
export interface CategoryBudgetStatus {
  budgeted: number;
  spent: number;
  remaining: number;
  percentUsed: number;
  valuationComplete?: boolean;
  budgetedComplete?: boolean;
  missingRatePairs?: string[];
  budgetedMissingRatePairs?: string[];
  /**
   * The category of the line these figures are, and its name: the asked
   * category's own, or the parent's whose line includes it; `null` on the
   * float line, which has none.
   */
  lineCategoryId?: string | null;
  lineCategoryName?: string;
  /**
   * The figures are the float line's: no line claims the category, so its
   * rows count on the float. `lineCategoryName` is the server's English name;
   * show the translated one.
   */
  isFloat?: boolean;
}

// Savings Rate report types
export interface SavingsRatePoint {
  /**
   * The month as structure (`YYYY-MM`), the way `BudgetTrendPoint` carries it.
   * Render it through `useDateFormat().formatMonth` (a table column) or
   * `useChartMonthFormat()` (a chart axis) and sort on this value: the server
   * used to send a `Mmm YYYY` label, which was English everywhere and sorted
   * alphabetically.
   */
  monthKey: string;
  income: number;
  expenses: number;
  savings: number;
  /** `null` while `valuationComplete` is `false`: a rate over subtotals is not the rate. */
  savingsRate: number | null;
  /** `false` when a row of the month had no rate: the figures are subtotals. */
  valuationComplete: boolean;
}

// Health Score History report types
export interface HealthScoreHistoryPoint {
  /** `YYYY-MM` -- see `SavingsRatePoint.monthKey`. */
  monthKey: string;
  score: number;
  label: string;
}
