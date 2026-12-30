'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ChartFlagShadowFilter,
  computeMinMaxFlagIndices,
  renderMinMaxFlagDots,
} from '@/components/investments/portfolio-chart-utils';
import { ChartTooltipPanel } from '@/components/reports/ChartTooltip';
import { ChartActiveDot } from '@/components/ui/ChartActiveDot';
import { useChartDateFormat } from '@/hooks/useChartDateFormat';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { chartColors } from '@/lib/chart-colors';
import { CHART_GRID_PROPS } from '@/lib/chart-style';
import { countOverdueOccurrences } from '@/lib/forecast';
import { gainLossColor } from '@/lib/format';
import { moneyDifference, type WhatIfPoint } from '@/lib/what-if/compare';
import type { WhatIfOverlay } from '@/lib/what-if/scenario';
import { ForecastTooltipTransactions } from '../ForecastTooltipTransactions';

interface WhatIfTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: WhatIfPoint }>;
  formatValue: (value: number) => string;
  formatChange: (value: number) => string;
  /** Names the account of each transaction, where the scenario adds up several. */
  accountNames?: ReadonlyMap<string, string>;
}

/** Both balances of the hovered day, their difference, and what the scenario applies. */
export function WhatIfTooltip({ active, payload, formatValue, formatChange, accountNames }: WhatIfTooltipProps) {
  const t = useTranslations('bills.whatIf');
  const tc = useTranslations('common');
  const formatChartDate = useChartDateFormat();
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  // They land on the first day, which would drop for no reason to be seen.
  const overdueCount = countOverdueOccurrences(point.transactions);
  const rows = [
    { key: 'scenario', color: chartColors.projected, label: t('chart.scenario'), value: point.scenario },
    { key: 'baseline', color: chartColors.primary, label: t('chart.baseline'), value: point.baseline },
  ];
  return (
    <ChartTooltipPanel>
      <div className="max-w-xs">
        <p className="font-medium text-gray-900 dark:text-gray-100 mb-1">{formatChartDate(point.date, 'MMM d')}</p>
        {rows.map((row) => (
          <p key={row.key} className="flex items-center gap-2 text-sm">
            <span
              aria-hidden="true"
              className="inline-block h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: row.color }}
            />
            <span className="text-gray-700 dark:text-gray-300">{row.label}</span>
            <span className={`ml-auto shrink-0 pl-3 font-semibold ${gainLossColor(row.value)}`}>
              {formatValue(row.value)}
            </span>
          </p>
        ))}
        {point.difference !== 0 && (
          <p className="flex items-center gap-2 text-sm">
            <span className="pl-4 text-gray-700 dark:text-gray-300">{t('chart.difference')}</span>
            <span className={`ml-auto shrink-0 pl-3 font-medium ${gainLossColor(point.difference)}`}>
              {formatChange(point.difference)}
            </span>
          </p>
        )}
        {overdueCount > 0 && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            {tc('scheduledOverdue.included', { count: overdueCount })}
          </p>
        )}
        <ForecastTooltipTransactions
          transactions={point.transactions}
          formatValue={formatValue}
          accountNames={accountNames}
        />
      </div>
    </ChartTooltipPanel>
  );
}

interface WhatIfForecastFigureProps {
  overlay: WhatIfOverlay;
  currencyCode: string;
  /** What the one baseline line adds up: every spendable account, or several picked ones. */
  note?: string;
  accountNames?: ReadonlyMap<string, string>;
  chartClassName?: string;
}

/**
 * The forecast with the What If scenario over it
 * (docs/specs/bills-what-if.md section 4): the baseline keeps its fill at
 * reduced strength, the scenario is a wider unfilled line, and a legend names
 * both, so neither is told by colour alone.
 */
export function WhatIfForecastFigure({
  overlay,
  currencyCode,
  note,
  accountNames,
  chartClassName = 'h-72',
}: WhatIfForecastFigureProps) {
  const t = useTranslations('bills');
  const tc = useTranslations('common');
  const { formatCurrency, formatCurrencyAxis, formatCurrencyFlag } = useNumberFormat();
  const { formatDate } = useDateFormat();
  const formatChartDate = useChartDateFormat();
  // Keyed by the value marked, so a new extreme shows its bubble again.
  const [dismissedHigh, setDismissedHigh] = useState<number | null>(null);
  const [dismissedLow, setDismissedLow] = useState<number | null>(null);
  const { points, baseline, scenario } = overlay;

  const formatValue = (value: number) => formatCurrency(value, currencyCode);
  const formatChange = (value: number) =>
    value > 0 ? t('whatIf.chart.more', { amount: formatValue(value) }) : formatValue(value);

  const flags = useMemo(() => computeMinMaxFlagIndices(points.map((p) => p.scenario)), [points]);
  const highValue = flags.show ? points[flags.maxIndex].scenario : null;
  const lowValue = flags.show ? points[flags.minIndex].scenario : null;
  const renderFlagDots = (props: { cx?: number; cy?: number; index?: number }) =>
    renderMinMaxFlagDots({
      cx: props.cx,
      cy: props.cy,
      index: props.index,
      flags,
      pointCount: points.length,
      highColor: chartColors.income,
      lowColor: chartColors.expense,
      highLabel: highValue === null ? '' : formatCurrencyFlag(highValue, currencyCode),
      lowLabel: lowValue === null ? '' : formatCurrencyFlag(lowValue, currencyCode),
      highDismissed: highValue !== null && highValue === dismissedHigh,
      lowDismissed: lowValue !== null && lowValue === dismissedLow,
      onDismissHigh: () => setDismissedHigh(highValue),
      onDismissLow: () => setDismissedLow(lowValue),
      dismissLabel: tc('chartFlag.dismiss'),
    });

  const summary = [
    { key: 'starting', label: t('forecast.summaryStarting'), now: baseline.starting, then: scenario.starting },
    { key: 'ending', label: t('forecast.summaryEnding'), now: baseline.ending, then: scenario.ending },
    {
      key: 'lowest',
      label: t('forecast.summaryLowest'),
      now: baseline.lowest,
      then: scenario.lowest,
      on: scenario.lowestDate,
    },
  ];

  return (
    <div data-testid="what-if-forecast">
      {note && <p className="mb-3 text-xs text-gray-500 dark:text-gray-400">{note}</p>}
      <ul
        aria-label={t('forecast.legendAriaLabel')}
        className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-3 text-xs"
      >
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-1 w-5 rounded-full"
            style={{ backgroundColor: chartColors.projected }}
          />
          <span className="font-semibold text-gray-900 dark:text-gray-100">{t('whatIf.chart.scenario')}</span>
        </li>
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-sm opacity-50"
            style={{ backgroundColor: chartColors.primary }}
          />
          <span className="text-gray-600 dark:text-gray-300">{t('whatIf.chart.baseline')}</span>
        </li>
      </ul>

      <div className={chartClassName} style={{ minHeight: 288 }}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          {/* top margin leaves headroom for the high-value bubble callout */}
          <ComposedChart data={points} margin={{ left: 0, right: 8, top: 20, bottom: 0 }}>
            <ChartFlagShadowFilter />
            <CartesianGrid {...CHART_GRID_PROPS} />
            <XAxis
              dataKey="date"
              tickFormatter={(value: string) => formatChartDate(value, 'MMM d')}
              tick={{ fill: chartColors.axis, fontSize: 12 }}
              tickLine={false}
              axisLine={{ stroke: chartColors.grid }}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fill: chartColors.axis, fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              tickFormatter={(value: number) => formatCurrencyAxis(value, currencyCode)}
              width="auto"
              domain={['auto', 'auto']}
            />
            <Tooltip
              content={
                <WhatIfTooltip formatValue={formatValue} formatChange={formatChange} accountNames={accountNames} />
              }
            />
            <ReferenceLine y={0} stroke={chartColors.expense} strokeDasharray="5 5" strokeOpacity={0.5} />
            <Area
              type="monotone"
              dataKey="baseline"
              name={t('whatIf.chart.baseline')}
              stroke={chartColors.primary}
              strokeWidth={1.5}
              strokeOpacity={0.55}
              fill={chartColors.primary}
              fillOpacity={0.08}
              dot={false}
              activeDot={ChartActiveDot}
            />
            <Line
              type="monotone"
              dataKey="scenario"
              name={t('whatIf.chart.scenario')}
              stroke={chartColors.projected}
              strokeWidth={3}
              fill="none"
              dot={renderFlagDots}
              activeDot={ChartActiveDot}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <dl className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700 grid grid-cols-3 gap-4 text-center">
        {summary.map(({ key, label, now, then, on }) => {
          const difference = moneyDifference(then, now, currencyCode);
          return (
            <div key={key}>
              <dt className="text-sm text-gray-500 dark:text-gray-400">{label}</dt>
              <dd
                className={`font-semibold ${
                  then < 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-gray-100'
                }`}
              >
                {formatValue(then)}
              </dd>
              {on && (
                <dd className="text-xs text-gray-500 dark:text-gray-400">
                  {t('whatIf.chart.onDate', { date: formatDate(on) })}
                </dd>
              )}
              {difference !== 0 && (
                <>
                  <dd className={`text-sm font-medium ${gainLossColor(difference)}`}>{formatChange(difference)}</dd>
                  <dd className="text-xs text-gray-500 dark:text-gray-400">
                    {t('whatIf.chart.before', { amount: formatValue(now) })}
                  </dd>
                </>
              )}
            </div>
          );
        })}
      </dl>
    </div>
  );
}
