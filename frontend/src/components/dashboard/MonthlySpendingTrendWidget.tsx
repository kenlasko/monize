'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { parseISO } from 'date-fns';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import { builtInReportsApi } from '@/lib/built-in-reports';
import { IncomeExpensePeriodItem } from '@/types/built-in-reports';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useReportData } from '@/hooks/useReportData';
import { useChartDateFormat } from '@/hooks/useChartDateFormat';
import { useWidgetConfig } from '@/hooks/useWidgetConfig';
import { resolveRangePreset } from '@/lib/date-range';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useFinancialYearStartMonth } from '@/hooks/useFinancialYearStartMonth';
import { chartColors } from '@/lib/chart-colors';
import { ChartTooltip } from '@/components/reports/ChartTooltip';
import { PartialDataNotice } from '@/components/reports/PartialDataNotice';
import { DateRangeSelector } from '@/components/ui/DateRangeSelector';
import { WidgetCard, WidgetConfigRow, WidgetMessage } from './WidgetCard';
import {
  MONTHLY_SPENDING_TREND_DEFAULT,
  TREND_RANGES,
  RangeConfig,
} from './widget-config';
import { CHART_GRID_PROPS } from '@/lib/chart-style';
import { ChartActiveDot } from '@/components/ui/ChartActiveDot';

const WIDGET_ID = 'monthly-spending-trend';

interface MonthlySpendingTrendWidgetProps {
  isLoading: boolean;
}

export function MonthlySpendingTrendWidget({ isLoading }: MonthlySpendingTrendWidgetProps) {
  const t = useTranslations('dashboard');
  const { formatCurrency, formatCurrencyAxis } = useNumberFormat();
  const formatChartDate = useChartDateFormat();
  const { config, updateConfig } = useWidgetConfig<RangeConfig>(
    WIDGET_ID,
    MONTHLY_SPENDING_TREND_DEFAULT,
  );

  const today = useFinancialToday();
  const financialYearStartMonth = useFinancialYearStartMonth();

  const { start, end } = useMemo(
    () => resolveRangePreset(config.range, { alignment: 'month', today, financialYearStartMonth }),
    [config.range, today, financialYearStartMonth],
  );

  const { data: response, isLoading: dataLoading } = useReportData(
    () =>
      builtInReportsApi.getIncomeVsExpenses({
        startDate: start || undefined,
        endDate: end,
      }),
    [start, end],
  );

  const chartData = useMemo(
    () =>
      (response?.data ?? []).map((item: IncomeExpensePeriodItem) => ({
        name: item.period,
        fullName: formatChartDate(parseISO(item.periodStart), 'MMM yyyy'),
        // The server's figures as they arrive: the tooltip prints them at the
        // currency's places, so a whole-unit value would read "$1,235.00"
        // for 1,234.56.
        Expenses: item.expenses,
        Income: item.income,
      })),
    [response, formatChartDate],
  );

  const configControls = (
    <WidgetConfigRow label={t('widgets.timeframe')}>
      <DateRangeSelector
        ranges={TREND_RANGES}
        value={config.range}
        onChange={(range) => updateConfig({ range })}
        size="sm"
      />
    </WidgetConfigRow>
  );

  const loading = isLoading || dataLoading;

  return (
    <WidgetCard
      title={t('monthlySpendingTrend.title')}
      titleHref="/reports/monthly-spending-trend"
      widgetId={WIDGET_ID}
      headerRight={
        <span className="text-sm text-gray-500 dark:text-gray-400">
          {t(`widgets.rangeLabels.${config.range}` as Parameters<typeof t>[0])}
        </span>
      }
      configControls={configControls}
      configTitle={t('monthlySpendingTrend.title')}
    >
      {loading ? (
        <div className="flex-1 min-h-[260px] animate-pulse skeleton-shimmer rounded-md bg-gray-100 dark:bg-gray-700/50" />
      ) : chartData.length === 0 ? (
        <WidgetMessage>{t('monthlySpendingTrend.empty')}</WidgetMessage>
      ) : (
        <>
        <PartialDataNotice
          missingCurrencies={response?.missingCurrencies ?? []}
          excludedCount={response?.excludedCount ?? 0}
          displayCurrency={response?.currency ?? ''}
        />
        <div className="flex-1 min-h-[260px]">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <LineChart data={chartData} margin={{ left: 4, right: 8, top: 4 }}>
              <CartesianGrid {...CHART_GRID_PROPS} />
              <XAxis
                dataKey="name"
                tickFormatter={(value) => chartData.find((d) => d.name === value)?.fullName ?? String(value)}
                tick={{ fontSize: 11 }}
              />
              <YAxis tickFormatter={formatCurrencyAxis} tick={{ fontSize: 11 }} width={56} />
              <Tooltip
                content={({ active, payload }) => (
                  <ChartTooltip
                    active={active}
                    label={
                      (payload?.[0]?.payload as { fullName?: string } | undefined)?.fullName
                    }
                    payload={payload as readonly { name?: string; value?: number; color?: string }[]}
                    formatValue={(v) => formatCurrency(Number(v))}
                  />
                )}
              />
              <Legend />
              <Line
                activeDot={ChartActiveDot}
                type="monotone"
                dataKey="Expenses"
                name={t('monthlySpendingTrend.expenses')}
                stroke={chartColors.expense}
                strokeWidth={2}
                dot={false}
              />
              <Line
                activeDot={ChartActiveDot}
                type="monotone"
                dataKey="Income"
                name={t('monthlySpendingTrend.income')}
                stroke={chartColors.income}
                strokeWidth={2}
                dot={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
        </>
      )}
    </WidgetCard>
  );
}
