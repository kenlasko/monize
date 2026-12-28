/**
 * Pivot tables in custom reports and custom investment reports
 * (docs/specs/custom-report-pivot.md). Mirrors
 * backend/src/reports/dto/pivot-result.dto.ts and the pivot enums of
 * backend/src/reports/entities/custom-report.entity.ts.
 */

/** A custom report's pivot axis field. */
export enum PivotField {
  CATEGORY = 'CATEGORY',
  /** The category tree under Income and Expenses, closing on Net income. */
  INCOME_EXPENSE = 'INCOME_EXPENSE',
  CATEGORY_GROUP = 'CATEGORY_GROUP',
  PAYEE = 'PAYEE',
  ACCOUNT = 'ACCOUNT',
  ACCOUNT_TYPE = 'ACCOUNT_TYPE',
  TAG = 'TAG',
  TAG_KEY = 'TAG_KEY',
  YEAR = 'YEAR',
  QUARTER = 'QUARTER',
  MONTH = 'MONTH',
  WEEK = 'WEEK',
}

/** An investment report's pivot axis field. */
export enum InvestmentPivotField {
  ACCOUNT = 'ACCOUNT',
  SECURITY = 'SECURITY',
  SECURITY_TYPE = 'SECURITY_TYPE',
  CURRENCY = 'CURRENCY',
}

export enum PivotSortBy {
  LABEL = 'LABEL',
  TOTAL = 'TOTAL',
}

export enum PivotPercentOf {
  NONE = 'NONE',
  ROW = 'ROW',
  COLUMN = 'COLUMN',
  GRAND = 'GRAND',
}

export type PivotSortDirection = 'ASC' | 'DESC';

export interface PivotAxisConfig<F extends string = PivotField> {
  field: F;
  /** TAG_KEY only: the key whose values are the headers. */
  tagKey?: string;
  sortBy?: PivotSortBy;
  sortDirection?: PivotSortDirection;
}

export interface PivotConfig {
  rows: PivotAxisConfig;
  columns: PivotAxisConfig;
  percentOf?: PivotPercentOf;
  /** Reconcile the one Tag key axis against the report's accounts; absent is off. */
  reconcileAccounts?: boolean;
  /** Add realized capital gains and losses to an Income and expenses pivot that has a Net income. */
  includeRealizedGains?: boolean;
}

/** The money columns an investment pivot can sum, or `count` (holdings). */
export const INVESTMENT_PIVOT_MEASURES = [
  'marketValue',
  'costBasis',
  'gain',
  'priceAppreciation',
  'todaysTotalChange',
  'income',
  'commissions',
  'purchases',
  'sales',
  'reinvestments',
  'realizedGains',
  'count',
] as const;
export type InvestmentPivotMeasure = (typeof INVESTMENT_PIVOT_MEASURES)[number];

export interface InvestmentPivotConfig {
  rows: PivotAxisConfig<InvestmentPivotField>;
  columns: PivotAxisConfig<InvestmentPivotField>;
  measure: InvestmentPivotMeasure;
  percentOf?: PivotPercentOf;
}

export interface PivotFigure {
  /** `null` while something is missing from it; `knownValue` is then the known part. */
  value: number | null;
  knownValue?: number;
  incomplete?: true;
  count: number;
  /** Absent when no share is asked for; `null` when it cannot be worked out. */
  percentage?: number | null;
}

/** A header the client names: lines with nothing on an axis, and the lines of an Income and expenses axis. */
export type PivotSpecialKey =
  | 'income'
  | 'expense'
  | 'transfers'
  | 'netIncome'
  | 'overallTotal'
  | 'operatingResult'
  | 'realizedGains'
  | 'realizedLosses'
  | 'overallResult'
  | 'uncategorized'
  | 'noCategory'
  | 'noGroup'
  | 'noPayee'
  | 'untagged'
  | 'noValue';

export interface PivotDrill {
  categoryId?: string;
  /** A section's lines as the register's category filter pseudo-ids (`SPECIAL_CATEGORY_FILTER_IDS`), where those list them exactly. */
  categoryTypes?: string[];
  /** The categories those lines hold, for a report that filters by category itself or where the types are absent. */
  heldCategoryIds?: string[];
  /** On an Income and expenses axis: every line is a transfer leg (true), or none is (false). */
  transfers?: boolean;
  categoryGroupId?: string;
  payeeId?: string;
  accountIds?: string[];
  tagIds?: string[];
  tagNames?: string[];
  startDate?: string;
  endDate?: string;
}

export interface PivotHeader {
  key: string;
  label: string;
  depth: number;
  subtotal?: true;
  own?: true;
  special?: PivotSpecialKey;
  color?: string;
  drill?: PivotDrill;
}

export interface PivotAxisResult<F extends string = string> {
  field: F;
  tagKey?: string;
  headers: PivotHeader[];
  overlapping: boolean;
  /** The closing line's header (Net income, Overall result, Overall total); absent, it is "Total". */
  total?: PivotHeader;
}

/** Why the server computed no reconciliation. */
export type PivotReconciliationReason = 'noAccount' | 'mixedGroup' | 'severalGroups' | 'accountUnavailable';

/**
 * A tag key reconciled against the balances of the report's accounts, in the
 * report's currency whatever its metric
 * (docs/specs/custom-report-pivot.md section 9).
 */
export interface PivotReconciliationFigures {
  tagKey: string;
  asOf: string;
  /** The day foreign accounts convert at: `asOf`, or today while it is to come. */
  rateDate: string;
  notComputedReason?: undefined;
  accounts: { id: string; name: string; figure: PivotFigure }[];
  accountsTotal: PivotFigure;
  taggedTotal: PivotFigure;
  /** Accounts total less tagged total. */
  unassigned: PivotFigure;
  /** Currencies with no rate into the report's at `rateDate`. */
  missingCurrencies: string[];
  provisionalCount: number;
}

export interface PivotReconciliationRefusal {
  tagKey: string;
  asOf: string;
  notComputedReason: PivotReconciliationReason;
}

export type PivotReconciliation = PivotReconciliationFigures | PivotReconciliationRefusal;

/** The sales whose realized gain cannot be worked out, and what each is missing. */
export interface RealizedGaps {
  unknownCount: number;
  unknownSecurities: string[];
  missingRatePairs: string[];
}

export interface PivotRealizedGains extends RealizedGaps {
  /** Empty when the gains are in the table; else every reason they are not. */
  leftOut: ('filter' | 'axis')[];
}

export interface PivotResult<F extends string = string> {
  rows: PivotAxisResult<F>;
  columns: PivotAxisResult<F>;
  cells: Record<string, Record<string, PivotFigure>>;
  rowTotals: Record<string, PivotFigure>;
  columnTotals: Record<string, PivotFigure>;
  grandTotal: PivotFigure | null;
  percentOf: PivotPercentOf;
  /** Present when the layout asks for it (`PivotConfig.reconcileAccounts`). */
  reconciliation?: PivotReconciliation;
  /** Present when the report asks for realized gains and has a Net income. */
  realized?: PivotRealizedGains;
}
