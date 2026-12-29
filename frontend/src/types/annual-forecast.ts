import type { RealizedGaps } from '@/types/pivot';

/** The Rolling Annual Forecast (docs/specs/rolling-annual-forecast.md). */
export interface AnnualForecastParams {
  budgetId: string;
  year: number;
  includeRealizedGains?: boolean;
}

/** One figure, in the budget's currency; money out is negative. */
export interface ForecastCell {
  /** `null` while a part of it is unknown; `known` is then the rest. */
  value: number | null;
  known: number;
  missingRatePairs?: string[];
}

export interface ForecastFigures {
  months: ForecastCell[];
  total: ForecastCell;
  /** The year's budget; `null` for a figure nothing plans (realized gains). */
  budget: ForecastCell | null;
  /** Forecast less budget; `null` when either is unknown or absent. */
  difference: number | null;
}

export interface ForecastRow extends ForecastFigures {
  key: string;
  kind: 'line' | 'group' | 'outsideTransferIncome' | 'uncategorized';
  categoryId: string | null;
  /** The category's or the account's own name; the client names the rest. */
  name: string;
  isFloat?: true;
  isTransfer?: true;
  isTransferIn?: true;
  ownLineOfGroup?: true;
  isUnbudgeted?: true;
  children: ForecastRow[];
}

export interface ForecastSection extends ForecastFigures {
  rows: ForecastRow[];
}

export interface ForecastRealized extends RealizedGaps {
  gains: ForecastFigures;
  losses: ForecastFigures;
  /** Categorized trading charges added back so each counts once; `null` when none. */
  tradingCharges: ForecastFigures | null;
  totalResult: ForecastFigures;
  /** The last month a sale can be in; `null` for a year not begun. */
  through: string | null;
}

/** `GET /built-in-reports/annual-forecast`. */
export interface AnnualForecast {
  budgetId: string;
  year: number;
  currencyCode: string;
  /** The twelve months, `YYYY-MM`. */
  months: string[];
  /** The last month read from the ledger; `null` when every month is budget. */
  actualThrough: string | null;
  income: ForecastSection;
  expenses: ForecastSection;
  operatingResult: ForecastFigures;
  /** `null` unless the realized figures were asked for. */
  realized: ForecastRealized | null;
  /** `null` when the budget has no transfers. */
  transfers: ForecastSection | null;
  tradingCharges: number | null;
  valuationComplete: boolean;
  missingRatePairs: string[];
}
