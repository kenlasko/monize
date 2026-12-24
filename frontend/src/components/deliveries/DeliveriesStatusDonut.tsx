'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { DonutCalloutChart, type DonutCalloutSlice } from '@/components/dashboard/DonutCalloutChart';
import { Card } from '@/components/ui/Card';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { CHART_TOOLTIP_CLASS } from '@/lib/chart-style';
import { tourAnchor, TOUR_ANCHORS } from '@/lib/tours/anchors';
import { DELIVERY_STATUS_COLOR } from './delivery-status-colors';
import { useDeliveryStatusLabel } from './useDeliveryStatusLabel';
import type { StatusCount } from './delivery-summary';

interface DeliveriesStatusDonutProps {
  /** The packages on the way by status; statuses with none are left out. */
  byStatus: readonly StatusCount[];
  total: number;
}

/**
 * The packages on the way as a donut, one slice per status in its own colour,
 * each named in a box beside its slice rather than in a legend.
 */
export function DeliveriesStatusDonut({ byStatus, total }: DeliveriesStatusDonutProps) {
  const t = useTranslations('deliveries');
  const statusLabel = useDeliveryStatusLabel();
  const { formatNumber, formatPercent } = useNumberFormat();

  const slices = useMemo<DonutCalloutSlice[]>(
    () =>
      byStatus.map(({ status, count }) => ({
        key: status,
        name: statusLabel(status),
        value: count,
        color: DELIVERY_STATUS_COLOR[status].chart,
      })),
    [byStatus, statusLabel],
  );

  const describe = (value: number) =>
    t('tab.statusChart.value', {
      count: value,
      share: formatPercent(total === 0 ? 0 : (value / total) * 100, 0),
    });

  return (
    <Card
      as="section"
      aria-labelledby="deliveries-status-chart-title"
      padding="md"
      className="flex min-h-[340px] flex-col"
      {...tourAnchor(TOUR_ANCHORS.deliveriesStatusChart)}
    >
      <h2 id="deliveries-status-chart-title" className="mb-2 text-base font-semibold text-gray-900 dark:text-gray-100">
        {t('tab.statusChart.title')}
      </h2>
      {total === 0 ? (
        <p className="flex flex-1 items-center justify-center text-sm text-gray-500 dark:text-gray-400">
          {t('tab.statusChart.empty')}
        </p>
      ) : (
        <DonutCalloutChart
          slices={slices}
          view="callouts"
          label={t('tab.statusChart.label')}
          formatValue={(value) => describe(value)}
          center={{ label: t('tab.statusChart.total'), value: formatNumber(total, 0) }}
          renderTooltip={(slice) => (
            <div className={CHART_TOOLTIP_CLASS}>
              <p className="font-medium text-gray-900 dark:text-gray-100">{slice.name}</p>
              <p className="text-gray-600 dark:text-gray-400">{describe(slice.value)}</p>
            </div>
          )}
        />
      )}
    </Card>
  );
}
