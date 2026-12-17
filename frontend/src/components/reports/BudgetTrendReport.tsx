'use client';

import { useState, useMemo, useRef } from 'react';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { budgetsApi } from '@/lib/budgets';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useChartMonthFormat } from '@/hooks/useChartMonthFormat';
import { useTranslations } from 'next-intl';
import { useReportData } from '@/hooks/useReportData';
import { ReportToolbarActions } from '@/components/reports/ReportToolbarActions';
import { ReportToolbar } from '@/components/reports/ReportToolbar';
import { ReportError } from '@/components/reports/ReportError';
import { chartColors } from '@/lib/chart-colors';
import { resolvePdfColor } from '@/components/reports/resolve-pdf-color';
import { EmptyState } from '@/components/ui/EmptyState';
import { CHART_GRID_PROPS, CHART_TOOLTIP_CLASS } from '@/lib/chart-style';
import { ChartActiveDot } from '@/components/ui/ChartActiveDot';
import { CARD_CLASS } from '@/components/ui/Card';
import { DateRangeSelector } from '@/components/ui/DateRangeSelector';
import { useReportPeriod } from '@/hooks/useReportPeriod';
import { REPORT_RANGES_MONTHLY } from '@/lib/report-period';
import { budgetReportMonths } from '@/lib/budget-report-months';


export function BudgetTrendReport() {
  const t = useTranslations('reports');
  const { formatCurrencyCompact: formatCurrency, formatPercentTrimmed } = useNumberFormat();
  // Two month formatters, for two different surfaces: the PDF's month COLUMN
  // follows the user's date-format preference like every other date in a table,
  // while the chart's month AXIS localizes the month name like every other
  // chart. `useChartMonthFormat` explains why swapping them is a defect.
  const { formatMonth } = useDateFormat();
  const formatChartMonth = useChartMonthFormat();
  const chartRef = useRef<HTMLDivElement>(null);
  const [selectedBudgetIdState, setSelectedBudgetId] = useState<string>('');
  const { dateRange, setDateRange, startDate, setStartDate, endDate, setEndDate, resolvedRange, isValid, periodNav } =
    useReportPeriod({ defaultRange: '1y', alignment: 'month' });
  // The budget reports are month-granular: the period's months, or none for
  // an unfinished custom range.
  const reportMonths = useMemo(
    () => (isValid ? budgetReportMonths(resolvedRange) : null),
    [isValid, resolvedRange],
  );
  const startMonth = reportMonths?.startMonth;
  const endMonth = reportMonths?.endMonth;

  const {
    data: budgetsData,
    isLoading: budgetsLoading,
    error: budgetsError,
    reload: reloadBudgets,
  } = useReportData(() => budgetsApi.getAll(), []);

  const budgets = useMemo(() => budgetsData ?? [], [budgetsData]);

  // Auto-select the active budget (or first) until the user picks one. Derived
  // during render rather than via setState-in-effect.
  const autoSelectedBudgetId = useMemo(() => {
    const active = budgets.find((b) => b.isActive);
    return active?.id ?? budgets[0]?.id ?? '';
  }, [budgets]);
  const selectedBudgetId = selectedBudgetIdState || autoSelectedBudgetId;

  const {
    data: trendResponse,
    isLoading: trendLoading,
    error: trendError,
    reload: reloadTrend,
  } = useReportData(
    () =>
      selectedBudgetId && endMonth
        ? budgetsApi.getTrend(selectedBudgetId, { startMonth, endMonth })
        : Promise.resolve(null),
    [selectedBudgetId, startMonth, endMonth],
  );

  const trendData = useMemo(() => trendResponse ?? [], [trendResponse]);

  const handleExportPdf = async () => {
    const { exportToPdf } = await import('@/lib/pdf-export');
    const headers = [t('budgetTrend.colMonth'), t('budgetTrend.colBudgeted'), t('budgetTrend.colActual'), t('budgetTrend.colPercentUsed')];
    const rows = trendData.map((point) => [
      formatMonth(point.monthKey),
      formatCurrency(point.budgeted),
      formatCurrency(point.actual),
      `${formatPercentTrimmed(point.percentUsed)}`,
    ]);
    await exportToPdf({
      title: t('budgetTrend.pdfTitle'),
      chartContainer: chartRef.current,
      chartLegend: [
        { color: resolvePdfColor(chartColors.primary), label: t('budgetTrend.seriesBudgeted') },
        { color: resolvePdfColor(chartColors.income), label: t('budgetTrend.seriesActual') },
      ],
      tableData: { headers, rows },
      filename: 'budget-trend',
    });
  };

  // The budget list is a one-shot prerequisite: it resolves before the
  // period's date fields exist. The trend's own error and load render inside
  // the one tree below, so a reload never unmounts a date being typed.
  if (budgetsError) {
    return <ReportError onRetry={reloadBudgets} />;
  }

  if (budgetsLoading) {
    return (
      <div className={`${CARD_CLASS} p-6`}>
        <div className="space-y-4">
          <Skeleton className="h-8 w-1/3" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  if (budgets.length === 0) {
    return (
      <div className={`${CARD_CLASS} p-6 text-center`}>
        <p className="text-gray-500 dark:text-gray-400">
          {t('budgetTrend.noBudgets')}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Controls */}
      <div className={`${CARD_CLASS} p-4`}>
        <ReportToolbar
          account={
            <select
              value={selectedBudgetId}
              onChange={(e) => setSelectedBudgetId(e.target.value)}
              className="px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
            >
              {budgets.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          }
          dateRange={
            <DateRangeSelector
              ranges={REPORT_RANGES_MONTHLY}
              value={dateRange}
              onChange={setDateRange}
              periodNav={periodNav}
              showCustom
              customStartDate={startDate}
              onCustomStartDateChange={setStartDate}
              customEndDate={endDate}
              onCustomEndDateChange={setEndDate}
            />
          }
          actions={
            <ReportToolbarActions onExportPdf={handleExportPdf} />
          }
        />
      </div>

      {/* Chart -- the controls above stay mounted while it reloads, so focus
          inside a custom date survives the refetch. */}
      <div ref={chartRef} className={`${CARD_CLASS} px-2 py-4 sm:p-6`}>
        {trendError ? (
          <ReportError onRetry={reloadTrend} />
        ) : trendLoading ? (
          <Skeleton className="h-64 w-full" />
        ) : trendData.length === 0 ? (
          <EmptyState title={t('budgetTrend.noData')} />
        ) : (
          <>
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <LineChart data={trendData}>
                  <CartesianGrid {...CHART_GRID_PROPS} />
                  <XAxis dataKey="monthKey" tick={{ fontSize: 12 }} tickFormatter={(value: string) => formatChartMonth(value)} />
                  <YAxis tickFormatter={(v) => formatCurrency(v)} tick={{ fontSize: 12 }} />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      return (
                        <div className={CHART_TOOLTIP_CLASS}>
                          <p className="text-sm font-medium text-gray-900 dark:text-gray-100 mb-1">{formatChartMonth(String(label))}</p>
                          {payload.map((entry) => (
                            <p key={entry.dataKey as string} className="text-sm" style={{ color: entry.color }}>
                              {entry.name}: {formatCurrency(entry.value as number)}
                            </p>
                          ))}
                        </div>
                      );
                    }}
                  />
                  <Legend />
                  <Line
                    activeDot={ChartActiveDot}
                    type="monotone"
                    dataKey="budgeted"
                    stroke={chartColors.primary}
                    strokeWidth={2}
                    strokeDasharray="5 5"
                    dot={{ r: 4 }}
                    name={t('budgetTrend.seriesBudgeted')}
                  />
                  <Line
                    activeDot={ChartActiveDot}
                    type="monotone"
                    dataKey="actual"
                    stroke={chartColors.income}
                    strokeWidth={2}
                    dot={{ r: 4 }}
                    name={t('budgetTrend.seriesActual')}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>

            {/* Summary stats */}
            <div className="mt-6 grid grid-cols-2 md:grid-cols-4 gap-4">
              {(() => {
                const avgBudgeted = trendData.reduce((s, p) => s + p.budgeted, 0) / trendData.length;
                const avgActual = trendData.reduce((s, p) => s + p.actual, 0) / trendData.length;
                const avgVariance = avgActual - avgBudgeted;
                const improving = trendData.length >= 2 &&
                  trendData[trendData.length - 1].percentUsed < trendData[0].percentUsed;
                return (
                  <>
                    <div className="text-center">
                      <p className="text-xs text-gray-500 dark:text-gray-400">{t('budgetTrend.avgBudgeted')}</p>
                      <p className="text-lg font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(avgBudgeted)}</p>
                    </div>
                    <div className="text-center">
                      <p className="text-xs text-gray-500 dark:text-gray-400">{t('budgetTrend.avgActual')}</p>
                      <p className="text-lg font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(avgActual)}</p>
                    </div>
                    <div className="text-center">
                      <p className="text-xs text-gray-500 dark:text-gray-400">{t('budgetTrend.avgVariance')}</p>
                      <p className={`text-lg font-semibold ${avgVariance > 0 ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'}`}>
                        {avgVariance > 0 ? '+' : ''}{formatCurrency(avgVariance)}
                      </p>
                    </div>
                    <div className="text-center">
                      <p className="text-xs text-gray-500 dark:text-gray-400">{t('budgetTrend.trend')}</p>
                      <p className={`text-lg font-semibold ${improving ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                        {improving ? t('budgetTrend.improving') : t('budgetTrend.worsening')}
                      </p>
                    </div>
                  </>
                );
              })()}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
