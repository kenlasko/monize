'use client';

import { useState, useMemo, useCallback, useRef } from 'react';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';
import { budgetsApi } from '@/lib/budgets';
import type { HealthScoreHistoryPoint } from '@/types/budget';
import { ReportToolbarActions } from '@/components/reports/ReportToolbarActions';
import { ReportToolbar } from '@/components/reports/ReportToolbar';
import { ReportError } from '@/components/reports/ReportError';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { useReportData } from '@/hooks/useReportData';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useChartMonthFormat } from '@/hooks/useChartMonthFormat';
import { useSortableTable, compareValues } from '@/hooks/useSortableTable';
import { chartColors, CHART_SERIES } from '@/lib/chart-colors';
import { useTranslations } from 'next-intl';
import { EmptyState } from '@/components/ui/EmptyState';
import { gainLossColor } from '@/lib/format';
import { CHART_GRID_PROPS, CHART_TOOLTIP_CLASS } from '@/lib/chart-style';
import { ChartActiveDot } from '@/components/ui/ChartActiveDot';
import { CARD_CLASS } from '@/components/ui/Card';
import { DateRangeSelector } from '@/components/ui/DateRangeSelector';
import { useReportPeriod } from '@/hooks/useReportPeriod';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { REPORT_RANGES_MONTHLY } from '@/lib/report-period';
import { budgetReportMonths } from '@/lib/budget-report-months';

/**
 * The `month` member names the COLUMN (and the key its stored sort preference
 * lives under); the value it sorts on is the point's `monthKey`.
 */
type HealthHistorySortField = 'month' | 'score' | 'grade' | 'change';

function getScoreColor(score: number): string {
  if (score >= 80) return chartColors.income;
  if (score >= 60) return chartColors.warning;
  if (score >= 40) return CHART_SERIES[8];
  return chartColors.expense;
}

export function HealthScoreHistoryReport() {
  const t = useTranslations('reports');
  // A month column follows the user's date-format preference; a month axis
  // localizes the month name. `useChartMonthFormat` explains the split.
  const { formatMonth } = useDateFormat();
  const formatChartMonth = useChartMonthFormat();

  const getScoreGrade = useCallback((score: number): { label: string; color: string } => {
    if (score >= 90) return { label: t('healthScoreHistory.gradeExcellent'), color: 'text-green-600 dark:text-green-400' };
    if (score >= 80) return { label: t('healthScoreHistory.gradeGood'), color: 'text-green-600 dark:text-green-400' };
    if (score >= 60) return { label: t('healthScoreHistory.gradeFair'), color: 'text-yellow-600 dark:text-yellow-400' };
    if (score >= 40) return { label: t('healthScoreHistory.gradePoor'), color: 'text-orange-600 dark:text-orange-400' };
    return { label: t('healthScoreHistory.gradeCritical'), color: 'text-red-600 dark:text-red-400' };
  }, [t]);

  const chartRef = useRef<HTMLDivElement>(null);
  const [selectedBudgetIdState, setSelectedBudgetId] = useState<string>('');
  const { dateRange, setDateRange, startDate, setStartDate, endDate, setEndDate, resolvedRange, isValid, periodNav } =
    useReportPeriod({ defaultRange: '1y', alignment: 'month' });
  const reportMonths = useMemo(
    () => (isValid ? budgetReportMonths(resolvedRange) : null),
    [isValid, resolvedRange],
  );
  const startMonth = reportMonths?.startMonth;
  const endMonth = reportMonths?.endMonth;
  // The last month's score is the CURRENT one only while the period ends this
  // month; a stepped-back period's last month is just its latest.
  const thisMonth = useFinancialToday().slice(0, 7);
  const lastScoreLabel =
    endMonth === undefined || endMonth >= thisMonth
      ? t('healthScoreHistory.currentScore')
      : t('healthScoreHistory.latestScore');
  const { sortField, sortDirection, handleSort } = useSortableTable<HealthHistorySortField>(
    'reports.health-score-history.sort',
    { field: 'month', direction: 'asc' },
  );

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
    data: historyData,
    isLoading: historyLoading,
    error: historyError,
    reload: reloadHistory,
  } = useReportData(
    () =>
      selectedBudgetId && endMonth
        ? budgetsApi.getHealthScoreHistory(selectedBudgetId, { startMonth, endMonth })
        : Promise.resolve(null),
    [selectedBudgetId, startMonth, endMonth],
  );

  const data = useMemo<HealthScoreHistoryPoint[]>(() => historyData ?? [], [historyData]);

  const sortedData = useMemo(() => {
    const indexed = data.map((point, idx) => {
      const grade = getScoreGrade(point.score);
      const prev = idx > 0 ? data[idx - 1].score : null;
      const change = prev !== null ? point.score - prev : null;
      return { point, grade, change };
    });
    indexed.sort((a, b) => {
      let comparison = 0;
      switch (sortField) {
        case 'month':
          // The KEY, not a rendered label: `YYYY-MM` sorts chronologically as
          // a string, while the server's old `Mmm YYYY` sorted alphabetically
          // (Apr, Aug, Dec, Feb, Jan...) and differently per language.
          comparison = compareValues(a.point.monthKey, b.point.monthKey);
          break;
        case 'score':
          comparison = compareValues(a.point.score, b.point.score);
          break;
        case 'grade':
          comparison = compareValues(a.grade.label, b.grade.label);
          break;
        case 'change':
          comparison = compareValues(a.change, b.change);
          break;
      }
      return sortDirection === 'asc' ? comparison : -comparison;
    });
    return indexed;
  }, [data, sortField, sortDirection, getScoreGrade]);

  const handleExportPdf = async () => {
    const { exportToPdf } = await import('@/lib/pdf-export');
    const curScore = data.length > 0 ? data[data.length - 1].score : 0;
    const avg = data.length > 0 ? Math.round(data.reduce((s, p) => s + p.score, 0) / data.length) : 0;
    const best = data.length > 0 ? Math.max(...data.map((p) => p.score)) : 0;
    const worst = data.length > 0 ? Math.min(...data.map((p) => p.score)) : 0;
    const up = data.length >= 2 && data[data.length - 1].score > data[0].score;
    const curColor = curScore >= 80 ? '#16a34a' : curScore >= 60 ? '#ca8a04' : '#dc2626';
    await exportToPdf({
      title: t('healthScoreHistory.pdfTitle'),
      summaryCards: [
        { label: lastScoreLabel, value: String(curScore), color: curColor },
        { label: t('healthScoreHistory.average'), value: String(avg), color: '#111827' },
        { label: t('healthScoreHistory.best'), value: String(best), color: '#16a34a' },
        { label: t('healthScoreHistory.worst'), value: String(worst), color: '#dc2626' },
        { label: t('healthScoreHistory.trajectory'), value: up ? t('healthScoreHistory.trajectoryUp') : data.length >= 2 ? t('healthScoreHistory.trajectoryDown') : '--', color: up ? '#16a34a' : '#dc2626' },
      ],
      chartContainer: chartRef.current,
      additionalTables: data.length > 0 ? [{
        title: t('healthScoreHistory.scoreHistory'),
        headers: [t('healthScoreHistory.colMonth'), t('healthScoreHistory.colScore'), t('healthScoreHistory.colGrade'), t('healthScoreHistory.colChange')],
        rows: data.map((point, idx) => {
          const grade = getScoreGrade(point.score);
          const prev = idx > 0 ? data[idx - 1].score : null;
          const change = prev !== null ? point.score - prev : null;
          return [
            formatMonth(point.monthKey),
            String(point.score),
            grade.label,
            change === null ? '--' : change > 0 ? `+${change}` : String(change),
          ];
        }),
      }] : undefined,
      filename: 'health-score-history',
    });
  };

  // The budget list is a one-shot prerequisite: it resolves before the
  // period's date fields exist. The history's own error and load render
  // inside the one tree below, so a reload never unmounts a date being typed.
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
          {t('healthScoreHistory.noBudgets')}
        </p>
      </div>
    );
  }

  const controls = (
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
  );

  const currentScore = data.length > 0 ? data[data.length - 1].score : 0;
  const avgScore = data.length > 0
    ? Math.round(data.reduce((s, p) => s + p.score, 0) / data.length)
    : 0;
  const bestScore = data.length > 0 ? Math.max(...data.map((p) => p.score)) : 0;
  const worstScore = data.length > 0 ? Math.min(...data.map((p) => p.score)) : 0;
  const improving = data.length >= 2 && data[data.length - 1].score > data[0].score;
  const currentGrade = getScoreGrade(currentScore);

  return (
    <div ref={chartRef} className="space-y-6">
      {/* Controls */}
      {controls}

      {historyError ? (
        <ReportError onRetry={reloadHistory} />
      ) : historyLoading ? (
        <div className={`${CARD_CLASS} p-6`}>
          <Skeleton className="h-64 w-full" />
        </div>
      ) : (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div className={`${CARD_CLASS} ui-rep-tile p-4 text-center`}>
              <p className="text-xs text-gray-500 dark:text-gray-400">{lastScoreLabel}</p>
              <p className={`text-2xl font-bold ${currentGrade.color}`}>{currentScore}</p>
              <p className={`text-xs ${currentGrade.color}`}>{currentGrade.label}</p>
            </div>
            <div className={`${CARD_CLASS} ui-rep-tile p-4 text-center`}>
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('healthScoreHistory.average')}</p>
              <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">{avgScore}</p>
            </div>
            <div className={`${CARD_CLASS} ui-rep-tile p-4 text-center`}>
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('healthScoreHistory.best')}</p>
              <p className="text-2xl font-bold text-green-600 dark:text-green-400">{bestScore}</p>
            </div>
            <div className={`${CARD_CLASS} ui-rep-tile p-4 text-center`}>
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('healthScoreHistory.worst')}</p>
              <p className="text-2xl font-bold text-red-600 dark:text-red-400">{worstScore}</p>
            </div>
            <div className={`${CARD_CLASS} ui-rep-tile p-4 text-center`}>
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('healthScoreHistory.trajectory')}</p>
              <p className={`text-2xl font-bold ${gainLossColor(improving ? 1 : -1)}`}>
                {improving ? t('healthScoreHistory.trajectoryUp') : data.length >= 2 ? t('healthScoreHistory.trajectoryDown') : '--'}
              </p>
            </div>
          </div>

          {/* Chart */}
          <div className={`${CARD_CLASS} p-6`}>
            {data.length === 0 ? (
              <EmptyState title={t('healthScoreHistory.noHistory')} />
            ) : (
              <div className="h-80">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <LineChart data={data}>
                    <CartesianGrid {...CHART_GRID_PROPS} />
                    <XAxis
                      dataKey="monthKey"
                      tick={{ fontSize: 12 }}
                      tickFormatter={(value: string) => formatChartMonth(value)}
                    />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                    <Tooltip
                      content={({ active, payload, label }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const point = payload[0]?.payload as HealthScoreHistoryPoint | undefined;
                        if (!point) return null;
                        const grade = getScoreGrade(point.score);
                        return (
                          <div className={CHART_TOOLTIP_CLASS}>
                            <p className="text-sm font-medium text-gray-900 dark:text-gray-100">{formatChartMonth(String(label))}</p>
                            <p className="text-lg font-bold" style={{ color: getScoreColor(point.score) }}>
                              {point.score} - {grade.label}
                            </p>
                          </div>
                        );
                      }}
                    />
                    <ReferenceLine y={80} stroke={chartColors.income} strokeDasharray="3 3" label={{ value: t('healthScoreHistory.refLineGood'), position: 'right', fill: chartColors.income, fontSize: 11 }} />
                    <ReferenceLine y={60} stroke={chartColors.warning} strokeDasharray="3 3" label={{ value: t('healthScoreHistory.refLineFair'), position: 'right', fill: chartColors.warning, fontSize: 11 }} />
                    <Line
                      activeDot={ChartActiveDot}
                      type="monotone"
                      dataKey="score"
                      stroke={chartColors.primary}
                      strokeWidth={3}
                      dot={(props: { cx?: number; cy?: number; payload?: HealthScoreHistoryPoint }) => {
                        const { cx, cy, payload } = props;
                        if (cx == null || cy == null || !payload) return <circle r={0} />;
                        return (
                          <circle
                            key={payload.monthKey}
                            cx={cx}
                            cy={cy}
                            r={5}
                            fill={getScoreColor(payload.score)}
                            stroke="white"
                            strokeWidth={2}
                          />
                        );
                      }}
                      name={t('healthScoreHistory.seriesHealthScore')}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* History table */}
          {data.length > 0 && (
            <div className={`${CARD_CLASS} p-4 sm:p-6`}>
              <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">{t('healthScoreHistory.scoreHistory')}</h3>
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 dark:border-gray-700">
                      <SortableHeader<HealthHistorySortField>
                        field="month"
                        sortField={sortField}
                        sortDirection={sortDirection}
                        onSort={handleSort}
                        className="py-2 pr-4 font-medium text-gray-500 dark:text-gray-400"
                      >
                        {t('healthScoreHistory.colMonth')}
                      </SortableHeader>
                      <SortableHeader<HealthHistorySortField>
                        field="score"
                        sortField={sortField}
                        sortDirection={sortDirection}
                        onSort={handleSort}
                        align="right"
                        className="py-2 pr-4 font-medium text-gray-500 dark:text-gray-400"
                      >
                        {t('healthScoreHistory.colScore')}
                      </SortableHeader>
                      <SortableHeader<HealthHistorySortField>
                        field="grade"
                        sortField={sortField}
                        sortDirection={sortDirection}
                        onSort={handleSort}
                        align="center"
                        className="py-2 pr-4 font-medium text-gray-500 dark:text-gray-400"
                      >
                        {t('healthScoreHistory.colGrade')}
                      </SortableHeader>
                      <SortableHeader<HealthHistorySortField>
                        field="change"
                        sortField={sortField}
                        sortDirection={sortDirection}
                        onSort={handleSort}
                        align="right"
                        className="py-2 font-medium text-gray-500 dark:text-gray-400"
                      >
                        {t('healthScoreHistory.colChange')}
                      </SortableHeader>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedData.map(({ point, grade, change }) => {
                      return (
                        <tr key={point.monthKey} className="border-b border-gray-100 dark:border-gray-700/50">
                          <td className="py-2 pr-4 text-gray-900 dark:text-gray-100">{formatMonth(point.monthKey)}</td>
                          <td className="py-2 pr-4 text-right font-medium" style={{ color: getScoreColor(point.score) }}>
                            {point.score}
                          </td>
                          <td className={`py-2 pr-4 text-center ${grade.color}`}>{grade.label}</td>
                          <td className={`py-2 text-right font-medium ${
                            change === null ? 'text-gray-400' :
                            change === 0 ? 'text-gray-500' :
                            gainLossColor(change)
                          }`}>
                            {change === null ? '--' : change > 0 ? `+${change}` : String(change)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
