'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card } from '@/components/ui/Card';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { chartColors } from '@/lib/chart-colors';
import {
  CHART_BAR_RADIUS_HORIZONTAL,
  CHART_GRID_PROPS_HORIZONTAL_BARS,
  CHART_TOOLTIP_CLASS,
} from '@/lib/chart-style';
import { DELIVERY_STATUS_COLOR } from './delivery-status-colors';
import { useDeliveryStatusLabel } from './useDeliveryStatusLabel';
import type { StatusAverage } from './delivery-summary';

interface DeliveriesStatusTimeChartProps {
  averages: readonly StatusAverage[];
  /** Mean days from the first event to delivery; null when nothing has been delivered. */
  averageDaysToDeliver: number | null;
  /** How many delivered packages the figures are over. */
  timedDeliveries: number;
}

interface Row extends StatusAverage {
  name: string;
}

/**
 * How long the delivered packages stayed in each status, on average, as one
 * bar per status in the status's own colour, with the order-to-door mean
 * above it. The figures cover the delivered packages the Past list holds.
 */
export function DeliveriesStatusTimeChart({
  averages,
  averageDaysToDeliver,
  timedDeliveries,
}: DeliveriesStatusTimeChartProps) {
  const t = useTranslations('deliveries');
  const statusLabel = useDeliveryStatusLabel();
  const { formatNumber } = useNumberFormat();
  const rows = useMemo<Row[]>(
    () => averages.map((average) => ({ ...average, name: statusLabel(average.status, 'delivery') })),
    [averages, statusLabel],
  );
  const days = (value: number) => t('tab.timeChart.days', { days: formatNumber(value, 1) });

  return (
    <Card
      as="section"
      aria-labelledby="deliveries-time-chart-title"
      padding="md"
      className="flex min-h-[340px] flex-col"
      data-testid="deliveries-time-chart"
    >
      <h2 id="deliveries-time-chart-title" className="text-base font-semibold text-gray-900 dark:text-gray-100">
        {t('tab.timeChart.title')}
      </h2>
      {averageDaysToDeliver === null || rows.length === 0 ? (
        <p className="flex flex-1 items-center justify-center text-center text-sm text-gray-500 dark:text-gray-400">
          {t('tab.timeChart.empty')}
        </p>
      ) : (
        <>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {t('tab.timeChart.subtitle', { count: timedDeliveries })}
          </p>
          <p
            className="mt-2 text-lg font-semibold tabular-nums"
            style={{ color: DELIVERY_STATUS_COLOR.delivered.chart }}
            data-testid="deliveries-time-to-deliver"
          >
            {t('tab.timeChart.toDeliver', { days: formatNumber(averageDaysToDeliver, 1) })}
          </p>
          <div className="mt-3 min-h-[220px] flex-1">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid {...CHART_GRID_PROPS_HORIZONTAL_BARS} />
                <XAxis
                  type="number"
                  tickFormatter={(value: number) => formatNumber(value, 0)}
                  tick={{ fontSize: 11, fill: chartColors.axis }}
                  stroke={chartColors.grid}
                  allowDecimals={false}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={112}
                  tick={{ fontSize: 11, fill: chartColors.axis }}
                  stroke={chartColors.grid}
                />
                <Tooltip
                  cursor={{ fill: chartColors.grid, opacity: 0.3 }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const row = payload[0].payload as Row;
                    return (
                      <div className={CHART_TOOLTIP_CLASS}>
                        <p className="font-medium text-gray-900 dark:text-gray-100">{row.name}</p>
                        <p className="text-gray-600 dark:text-gray-400">{days(row.averageDays)}</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          {t('tab.timeChart.samples', { count: row.samples })}
                        </p>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="averageDays" radius={CHART_BAR_RADIUS_HORIZONTAL} isAnimationActive={false}>
                  {rows.map((row) => (
                    <Cell key={row.status} fill={DELIVERY_STATUS_COLOR[row.status].chart} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </Card>
  );
}
