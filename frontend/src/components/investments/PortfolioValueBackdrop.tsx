'use client';

import { useId, useMemo } from 'react';
import { resolveRangePreset } from '@/lib/date-range';
import { chartColors } from '@/lib/chart-colors';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useReportData } from '@/hooks/useReportData';
import { usePortfolioRangeWindow } from '@/hooks/usePortfolioRangeWindow';
import { ChartAreaGradient } from '@/components/ui/ChartAreaGradient';
import { loadPortfolioValueSeries } from './portfolio-value-series';
import { BACKDROP_VIEWBOX, backdropSegments } from './portfolio-backdrop-path';

/** The whole history: the backdrop always shows every month the accounts have. */
const BACKDROP_RANGE = 'all';

interface PortfolioValueBackdropProps {
  /** The accounts the page selected; empty is every investment account. */
  accountIds: string[];
  /**
   * A single foreign account's own currency, so the shape follows the figure
   * printed over it; null is the reporting currency.
   */
  displayCurrency?: string | null;
  /**
   * Bumped by the page after a write or a price refresh, so the shape is asked
   * again with the values the headline over it now shows.
   */
  refreshKey?: number;
}

/**
 * The portfolio's value over its whole history, drawn faintly behind the
 * Total Portfolio Value headline of the Folio and Pebble styles. It plots the
 * series the Portfolio Value over Time chart plots with All selected -- the
 * securities alone, sampled at each month's end and closing on today
 * (`loadPortfolioValueSeries`) -- so the two shapes cannot differ. It has no
 * axis and no figure of its own: the chart further down the page is where the
 * values are read, and this is decoration that hides from assistive
 * technology.
 *
 * Nothing is drawn until the series for the current selection has answered, so
 * a change of accounts never leaves the previous selection's shape behind the
 * new total; a reload for the same selection keeps the shape on screen until
 * the new one lands. A failed request draws nothing: the chart below says why.
 */
export function PortfolioValueBackdrop({
  accountIds,
  displayCurrency = null,
  refreshKey = 0,
}: PortfolioValueBackdropProps) {
  const gradientId = `portfolio-backdrop-${useId().replace(/:/g, '')}`;
  const today = useFinancialToday();
  const base = useMemo(
    () => resolveRangePreset(BACKDROP_RANGE, { alignment: 'month', today }),
    [today],
  );
  const { start, end } = usePortfolioRangeWindow({ range: BACKDROP_RANGE, base });
  const accountIdsCsv = accountIds.length > 0 ? accountIds.join(',') : undefined;
  const currency = displayCurrency ?? undefined;

  // What the request asks for, without the refresh key (see above).
  const requestKey = JSON.stringify([start, end, accountIdsCsv ?? null, currency ?? null]);
  const { data, dataKey } = useReportData(
    () =>
      loadPortfolioValueSeries({
        range: BACKDROP_RANGE,
        start,
        end,
        accountIds: accountIdsCsv,
        displayCurrency: currency,
      }),
    [start, end, accountIdsCsv, currency, refreshKey],
    { requestKey },
  );

  const segments = useMemo(
    () => (data && dataKey === requestKey ? backdropSegments(data.points.map((p) => p.value)) : []),
    [data, dataKey, requestKey],
  );

  if (segments.length === 0) return null;

  return (
    <div
      aria-hidden="true"
      data-testid="portfolio-value-backdrop"
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
    >
      <svg
        className="h-full w-full"
        viewBox={`0 0 ${BACKDROP_VIEWBOX} ${BACKDROP_VIEWBOX}`}
        preserveAspectRatio="none"
        focusable="false"
      >
        <defs>
          <ChartAreaGradient id={gradientId} color={chartColors.primary} opacity={0.16} />
        </defs>
        {segments.map((segment) => (
          <g key={segment.line}>
            <path d={segment.area} fill={`url(#${gradientId})`} stroke="none" />
            <path
              d={segment.line}
              fill="none"
              stroke={chartColors.primary}
              strokeOpacity={0.4}
              strokeWidth={1.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ))}
      </svg>
    </div>
  );
}
