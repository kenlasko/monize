'use client';

import { useMemo } from 'react';
import { netWorthApi } from '@/lib/net-worth';
import { resolveRangePreset } from '@/lib/date-range';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useReportData } from '@/hooks/useReportData';
import { ValueBackdrop } from '@/components/ui/ValueBackdrop';

/** The whole history: the backdrop shows every month the user has. */
const BACKDROP_RANGE = 'all';

interface NetWorthBackdropProps {
  /**
   * Bumped by the page after every reload of its figures (a write, an undo, an
   * AI action), so the shape is asked again with the balances the Net Worth
   * over it now shows. The shape on screen stays until the new one lands.
   */
  refreshKey?: number;
}

/**
 * The user's net worth over its whole history, drawn faintly behind the Net
 * Worth headline of the Accounts page in the Folio and Pebble styles, as the
 * Investments page draws the portfolio's value behind its total
 * (`ValueBackdrop`). It plots the monthly net worth series the dashboard's net
 * worth chart and the Net Worth report read (`netWorthApi.getMonthly`, the
 * newest month being the current one). A month that did not fully convert
 * into the reporting currency is a subtotal, so it breaks the line rather than
 * drawing as a dip. A failed request draws nothing: the Net Worth report is
 * where the history is read.
 */
export function NetWorthBackdrop({ refreshKey = 0 }: NetWorthBackdropProps) {
  const today = useFinancialToday();
  const { data } = useReportData(
    () => {
      const { start, end } = resolveRangePreset(BACKDROP_RANGE, { alignment: 'month', today });
      return netWorthApi.getMonthly({ startDate: start || undefined, endDate: end });
    },
    [today, refreshKey],
  );

  const values = useMemo(
    () => (data ?? []).map((month) => (month.fxComplete === false ? null : month.netWorth)),
    [data],
  );

  return <ValueBackdrop values={values} testId="net-worth-backdrop" />;
}
