'use client';

import { useMemo } from 'react';
import { resolveRangePreset } from '@/lib/date-range';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useReportData } from '@/hooks/useReportData';
import { usePortfolioRangeWindow } from '@/hooks/usePortfolioRangeWindow';
import { loadPortfolioValueSeries, type PortfolioValuePoint } from './portfolio-value-series';

/** Every month the accounts have. */
const HISTORY_RANGE = 'all';

export interface PortfolioHistoryScope {
  /** The accounts to value; empty is every investment account. */
  accountIds: string[];
  /**
   * A single account's own currency, so the shape follows the figure printed
   * beside it; null is the reporting currency.
   */
  displayCurrency?: string | null;
  /** Bumped after a write or a price refresh, so the series is asked again. */
  refreshKey?: number;
}

export interface PortfolioHistorySeries {
  /** Null until the series for the current scope has answered. */
  points: PortfolioValuePoint[] | null;
  /** The latest request failed and nothing is held for the current scope. */
  failed: boolean;
  reload: () => void;
}

/**
 * The value of a set of accounts over their whole history: the series the
 * Portfolio Value over Time chart plots with All selected -- the securities
 * alone, sampled at each month's end and closing on today
 * (`loadPortfolioValueSeries`). `PortfolioValueBackdrop` and
 * `PortfolioHistoryChart` both read it here, so their shapes cannot differ.
 *
 * A change of scope holds nothing until its own series lands; a reload for the
 * same scope keeps the previous points until the new ones do.
 */
export function usePortfolioHistorySeries({
  accountIds,
  displayCurrency = null,
  refreshKey = 0,
}: PortfolioHistoryScope): PortfolioHistorySeries {
  const today = useFinancialToday();
  const base = useMemo(
    () => resolveRangePreset(HISTORY_RANGE, { alignment: 'month', today }),
    [today],
  );
  const { start, end } = usePortfolioRangeWindow({ range: HISTORY_RANGE, base });
  const accountIdsCsv = accountIds.length > 0 ? accountIds.join(',') : undefined;
  const currency = displayCurrency ?? undefined;

  // What the request asks for, without the refresh key (see above).
  const requestKey = JSON.stringify([start, end, accountIdsCsv ?? null, currency ?? null]);
  const { data, dataKey, error, reload } = useReportData(
    () =>
      loadPortfolioValueSeries({
        range: HISTORY_RANGE,
        start,
        end,
        accountIds: accountIdsCsv,
        displayCurrency: currency,
      }),
    [start, end, accountIdsCsv, currency, refreshKey],
    { requestKey },
  );

  const points = data && dataKey === requestKey ? data.points : null;
  return { points, failed: error !== null && points === null, reload };
}
