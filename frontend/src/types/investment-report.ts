// Mirrors backend/src/investment-reports. The column catalogue below must stay
// in sync with backend/src/investment-reports/investment-report-columns.ts.

import type {
  InvestmentPivotConfig,
  InvestmentPivotField,
  InvestmentPivotMeasure,
  PivotResult,
} from '@/types/pivot';

export enum InvestmentGroupBy {
  NONE = 'NONE',
  ACCOUNT = 'ACCOUNT',
  SYMBOL = 'SYMBOL',
  CURRENCY = 'CURRENCY',
}

export enum InvestmentSortDirection {
  ASC = 'ASC',
  DESC = 'DESC',
}

export type InvestmentColumnType =
  | 'text'
  | 'shares'
  | 'currency'
  | 'percent'
  | 'integer'
  | 'number'
  | 'date';

/**
 * A column's label and description live in the `reports` catalog under
 * `investmentReportLabels.columns.<key>`; read them through
 * `investmentColumnLabel` / `investmentColumnDescription`.
 */
export interface InvestmentColumnDef {
  key: string;
  type: InvestmentColumnType;
}

export const ALWAYS_INCLUDED_COLUMN = 'symbol';

export const INVESTMENT_REPORT_COLUMNS: InvestmentColumnDef[] = [
  { key: 'symbol', type: 'text' },
  { key: 'name', type: 'text' },
  { key: 'securityType', type: 'text' },
  { key: 'currency', type: 'text' },
  { key: 'account', type: 'text' },
  { key: 'quantity', type: 'shares' },
  { key: 'averageCost', type: 'currency' },
  { key: 'costBasis', type: 'currency' },
  { key: 'lastPrice', type: 'currency' },
  { key: 'marketValue', type: 'currency' },
  { key: 'gain', type: 'currency' },
  { key: 'gainPercent', type: 'percent' },
  { key: 'priceAppreciation', type: 'currency' },
  { key: 'portfolioPercent', type: 'percent' },
  { key: 'open', type: 'currency' },
  { key: 'dayHigh', type: 'currency' },
  { key: 'dayLow', type: 'currency' },
  { key: 'previousClose', type: 'currency' },
  { key: 'change', type: 'currency' },
  { key: 'changePercent', type: 'percent' },
  { key: 'todaysTotalChange', type: 'currency' },
  { key: 'volume', type: 'integer' },
  { key: 'lastTransactionDate', type: 'date' },
  { key: 'income', type: 'currency' },
  // Relabelled, value unchanged (docs/specs/investment-charges.md section 13).
  { key: 'commissions', type: 'currency' },
  { key: 'purchases', type: 'currency' },
  { key: 'sales', type: 'currency' },
  { key: 'reinvestments', type: 'currency' },
  { key: 'realizedGains', type: 'currency' },
  { key: 'exchangeRate', type: 'number' },
  { key: 'lastUpdated', type: 'date' },
  { key: 'fiftyTwoWeekHigh', type: 'currency' },
  { key: 'fiftyTwoWeekLow', type: 'currency' },
  { key: 'totalReturn1Week', type: 'percent' },
  { key: 'totalReturn4Weeks', type: 'percent' },
  { key: 'totalReturn3Month', type: 'percent' },
  { key: 'totalReturn1Year', type: 'percent' },
  { key: 'totalReturn3Year', type: 'percent' },
  { key: 'totalReturnYtd', type: 'percent' },
  { key: 'totalReturnAllDates', type: 'percent' },
  { key: 'totalAnnualizedReturn', type: 'percent' },
];

export const INVESTMENT_COLUMN_MAP: Record<string, InvestmentColumnDef> =
  Object.fromEntries(INVESTMENT_REPORT_COLUMNS.map((c) => [c.key, c]));

/** The `reports` namespace translator, as much of it as the column labels need. */
type ReportsTranslator = (key: string) => string;

/** A column's header in the reader's language; an unknown key is shown as-is. */
export function investmentColumnLabel(t: ReportsTranslator, key: string): string {
  return key in INVESTMENT_COLUMN_MAP ? t(`investmentReportLabels.columns.${key}.label`) : key;
}

/** What a column means, in the reader's language; empty for an unknown key. */
export function investmentColumnDescription(t: ReportsTranslator, key: string): string {
  return key in INVESTMENT_COLUMN_MAP ? t(`investmentReportLabels.columns.${key}.description`) : '';
}

export const GROUP_BY_LABELS: Record<InvestmentGroupBy, string> = {
  [InvestmentGroupBy.NONE]: 'No Grouping',
  [InvestmentGroupBy.ACCOUNT]: 'Account',
  [InvestmentGroupBy.SYMBOL]: 'Symbol',
  [InvestmentGroupBy.CURRENCY]: 'Currency',
};

export const SORT_DIRECTION_LABELS: Record<InvestmentSortDirection, string> = {
  [InvestmentSortDirection.ASC]: 'Ascending',
  [InvestmentSortDirection.DESC]: 'Descending',
};

export interface InvestmentReportConfig {
  columns: string[];
  accountIds: string[];
  sortColumn: string | null;
  sortDirection: InvestmentSortDirection;
  asOfDate: string | null;
  mergeAccounts?: boolean;
  /** Lay the holdings out as a pivot table; absent or `null` for the list. */
  pivot?: InvestmentPivotConfig | null;
}

export interface InvestmentReport {
  id: string;
  userId: string;
  name: string;
  description: string | null;
  icon: string | null;
  backgroundColor: string | null;
  groupBy: InvestmentGroupBy;
  config: InvestmentReportConfig;
  isFavourite: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateInvestmentReportData {
  name: string;
  description?: string;
  icon?: string;
  backgroundColor?: string;
  groupBy?: InvestmentGroupBy;
  config: {
    columns: string[];
    accountIds?: string[];
    sortColumn?: string | null;
    sortDirection?: InvestmentSortDirection;
    asOfDate?: string | null;
    mergeAccounts?: boolean;
    pivot?: InvestmentPivotConfig | null;
  };
  isFavourite?: boolean;
  sortOrder?: number;
}

export type UpdateInvestmentReportData = Partial<CreateInvestmentReportData>;

export type InvestmentCellValue = string | number | null;

export interface InvestmentReportRow {
  id: string;
  /** The holding's own (security) currency, for formatting native values. */
  currency: string;
  /**
   * Multiply this row's native monetary values by this to get base currency.
   * `null` when no rate exists for the pair: the base-currency value is
   * unknown, never 0 and never the native amount relabelled.
   */
  baseExchangeRate: number | null;
  values: Record<string, InvestmentCellValue>;
}

export interface InvestmentReportGroup {
  key: string;
  label: string;
  rows: InvestmentReportRow[];
}

export interface InvestmentReportResult {
  reportId: string;
  name: string;
  asOfDate: string;
  baseCurrency: string;
  groupBy: InvestmentGroupBy;
  columns: string[];
  groups: InvestmentReportGroup[];
  rowCount: number;
  /**
   * False when a pair the rows needed had no admissible rate. Read as
   * `=== false`: absent means the server said nothing, not that everything
   * converted. Every base-currency figure and every row's `portfolioPercent`
   * is then partial, and the caption over them says so.
   */
  fxComplete?: boolean;
  /** `"SEK->USD"` for each pair the rate door could not resolve. */
  missingPairs?: string[];
  /**
   * False when a held position had no price on or before the as-of date. Read
   * as `=== false` for the same reason as `fxComplete`, and reported as its
   * own cause: the repair is a price refresh, not a rate.
   */
  pricesComplete?: boolean;
  /** The symbol of each unpriced position. */
  unpricedSymbols?: string[];
  /** The holdings as a pivot of `measure` in `baseCurrency`, for a pivot report. */
  pivot?: PivotResult<InvestmentPivotField> & { measure: InvestmentPivotMeasure };
}
