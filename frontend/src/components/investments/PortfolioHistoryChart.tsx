'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { parseISO } from 'date-fns';
import { useChartDateFormat } from '@/hooks/useChartDateFormat';
import { HeroAreaChart, HeroChartSkeleton } from '@/components/dashboard/hero-parts';
import { ReportError } from '@/components/reports/ReportError';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import { usePortfolioHistorySeries } from './usePortfolioHistorySeries';

interface PortfolioHistoryChartProps {
  /** The accounts to value. */
  accountIds: string[];
  /** The currency the headline over the chart is printed in. */
  currency: string;
  /** Bumped after a write or a price refresh, as the headline is re-valued. */
  refreshKey?: number;
}

/**
 * An investment account's value over its whole history, drawn under the Total
 * Portfolio Value in the Pebble style as the dashboard hero draws the
 * portfolio (`HeroAreaChart`): the securities alone, sampled at each month's
 * end and closing on today. It fills the box it is given; the figures lie over
 * the top of that box, so what stands in the chart's place stands at its foot.
 */
export function PortfolioHistoryChart({ accountIds, currency, refreshKey }: PortfolioHistoryChartProps) {
  const t = useTranslations('investments');
  const formatChartDate = useChartDateFormat();
  const { points: series, failed, reload } = usePortfolioHistorySeries({
    accountIds,
    displayCurrency: currency,
    refreshKey,
  });
  const points = useMemo(
    () => (series ?? []).map((p) => ({ key: p.at, value: p.value })),
    [series],
  );

  if (failed) {
    return (
      <div className="flex h-full items-end justify-center pb-4">
        <ReportError inline onRetry={reload} />
      </div>
    );
  }
  if (series === null) return <HeroChartSkeleton />;
  if (series.length === 0) {
    return (
      <p className="flex h-full items-end justify-center pb-4 text-sm text-gray-500 dark:text-gray-400">
        {t('investmentValueChart.noDataForPeriod')}
      </p>
    );
  }
  // Not one day could be valued: an empty plot would say nothing of why.
  if (series.every((p) => p.value === null)) {
    return (
      <div className="flex h-full items-end justify-center pb-4">
        <UnknownAmount reason={series[series.length - 1].unknownReason} />
      </div>
    );
  }
  return (
    <HeroAreaChart
      points={points}
      currency={currency}
      gradientId="accountPortfolioHistory"
      formatTick={(key) => formatChartDate(parseISO(key), 'MMM yy')}
      formatTooltipKey={(key) => formatChartDate(parseISO(key), 'MMM d, yyyy')}
    />
  );
}
