'use client';

import { useState, useMemo, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { canShowWeekendWeekdayPie, WeekendWeekdayAmountBars } from '@/components/reports/WeekendWeekdayAmountBars';
import { builtInReportsApi } from '@/lib/built-in-reports';
import { CHART_SERIES } from '@/lib/chart-colors';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useReportPeriod } from '@/hooks/useReportPeriod';
import { DateRangeSelector } from '@/components/ui/DateRangeSelector';
import { ReportToolbarActions } from '@/components/reports/ReportToolbarActions';
import { ReportToolbar } from '@/components/reports/ReportToolbar';
import { useReportData } from '@/hooks/useReportData';
import { ReportError } from '@/components/reports/ReportError';
import { resolvePdfColor } from '@/components/reports/resolve-pdf-color';
import { PartialDataNotice } from '@/components/reports/PartialDataNotice';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import { isComplete, reportTotal, type ConvertedTotal } from '@/lib/currency-total';
import { EmptyState } from '@/components/ui/EmptyState';
import { SEGMENTED_GROUP_CLASS, segmentClass } from '@/components/ui/segmented-control';
import { CHART_BAR_RADIUS, CHART_BAR_RADIUS_HORIZONTAL, CHART_GRID_PROPS, CHART_GRID_PROPS_HORIZONTAL_BARS, CHART_TOOLTIP_CLASS } from '@/lib/chart-style';
import { CARD_CLASS } from '@/components/ui/Card';

// Weekend purple vs weekday blue, drawn from the categorical theme palette.
const WEEKEND_COLOR = CHART_SERIES[4];
const WEEKDAY_COLOR = CHART_SERIES[0];

interface DaySpendingDisplay {
  day: string;
  dayIndex: number;
  total: number;
  count: number;
  average: number;
  isWeekend: boolean;
}

interface WeekendVsWeekdayTooltipProps {
  active?: boolean;
  payload?: Array<{ name: string; value: number; color: string }>;
  label?: string;
  formatCurrency: (value: number) => string;
}

function WeekendVsWeekdayTooltip({ active, payload, label, formatCurrency }: WeekendVsWeekdayTooltipProps) {
  if (active && payload && payload.length) {
    return (
      <div className={CHART_TOOLTIP_CLASS}>
        <p className="font-medium text-gray-900 dark:text-gray-100 mb-1">{label}</p>
        {payload.map((entry, index) => (
          <p key={index} className="text-sm" style={{ color: entry.color }}>
            {entry.name}: {formatCurrency(entry.value)}
          </p>
        ))}
      </div>
    );
  }
  return null;
}

type WeekendViewType = 'comparison' | 'byDay' | 'categories';

const VIEW_OPTIONS = [
  { value: 'comparison', labelKey: 'weekendVsWeekday.viewOverview' },
  { value: 'byDay', labelKey: 'weekendVsWeekday.viewByDay' },
  { value: 'categories', labelKey: 'weekendVsWeekday.viewByCategory' },
] as const satisfies ReadonlyArray<{ value: WeekendViewType; labelKey: string }>;

export function WeekendVsWeekdayReport() {
  const t = useTranslations('reports');
  const tc = useTranslations('common');
  const DAY_NAMES = tc.raw('weekdaysShort') as string[];
  const { formatCurrencyCompact: formatCurrency, formatCurrencyAxis, formatPercent, defaultCurrency } = useNumberFormat();
  const chartRef = useRef<HTMLDivElement>(null);
  const { dateRange, setDateRange, resolvedRange, periodNav } = useReportPeriod({ defaultRange: '3m' });
  const [viewType, setViewType] = useState<WeekendViewType>('comparison');

  const { start: rangeStart, end: rangeEnd } = resolvedRange;

  const { data: reportData, isLoading, error, reload } = useReportData(
    () =>
      builtInReportsApi.getWeekendVsWeekday({
        startDate: rangeStart,
        endDate: rangeEnd,
      }),
    [rangeStart, rangeEnd],
  );

  const { weekendCount, weekdayCount, dayData } = useMemo(() => {
    if (!reportData) {
      return {
        weekendCount: 0,
        weekdayCount: 0,
        dayData: [] as DaySpendingDisplay[],
      };
    }

    const { summary, byDay } = reportData;

    const dayData: DaySpendingDisplay[] = DAY_NAMES.map((dayName, index) => {
      const dayInfo = byDay.find((d) => d.dayOfWeek === index);
      const total = dayInfo?.total || 0;
      const count = dayInfo?.count || 0;
      return {
        day: dayName,
        dayIndex: index,
        total,
        count,
        average: count > 0 ? total / count : 0,
        isWeekend: index === 0 || index === 6,
      };
    });

    return {
      weekendCount: summary.weekendCount,
      weekdayCount: summary.weekdayCount,
      dayData,
    };
  }, [reportData, DAY_NAMES]);

  const categoryComparison = useMemo(() => {
    if (!reportData) {
      return [];
    }

    return reportData.byCategory
      .map((cat) => ({ ...cat, name: cat.categoryName }))
      .sort((a, b) => (b.weekendTotal + b.weekdayTotal) - (a.weekendTotal + a.weekdayTotal))
      .slice(0, 10);
  }, [reportData]);

  // A total is `null` when a row could not be converted; what is shown is the
  // part that did, marked as a subtotal. An average or a share over a total
  // nobody knows is not a number, so each is withheld (`null`) rather than
  // computed over the known parts.
  const summary = reportData?.summary;
  const weekendKnown = reportTotal(summary?.weekendTotal ?? summary?.knownWeekendTotal ?? 0, summary?.weekendTotal === null ? reportData : null);
  const weekdayKnown = reportTotal(summary?.weekdayTotal ?? summary?.knownWeekdayTotal ?? 0, summary?.weekdayTotal === null ? reportData : null);
  const weekendTotal = weekendKnown.value;
  const weekdayTotal = weekdayKnown.value;
  const reportingCurrency = reportData?.currency ?? defaultCurrency;
  const shareKnown = summary?.weekendTotal != null && summary?.weekdayTotal != null;
  // Each mean, and the gap between them, is the server's, divided and
  // subtracted from the unrounded sums; a backend that predates the fields
  // gets them from its two totals.
  const legacyWeekendAvg = isComplete(weekendKnown) ? (weekendCount > 0 ? weekendTotal / weekendCount : 0) : null;
  const legacyWeekdayAvg = isComplete(weekdayKnown) ? (weekdayCount > 0 ? weekdayTotal / weekdayCount : 0) : null;
  const weekendAvg = summary?.weekendAverage !== undefined ? summary.weekendAverage : legacyWeekendAvg;
  const weekdayAvg = summary?.weekdayAverage !== undefined ? summary.weekdayAverage : legacyWeekdayAvg;
  const avgDifference =
    summary?.averageDifference !== undefined
      ? summary.averageDifference
      : legacyWeekendAvg === null || legacyWeekdayAvg === null
        ? null
        : legacyWeekendAvg - legacyWeekdayAvg;
  const totalSpending = weekendTotal + weekdayTotal;
  const showPie = canShowWeekendWeekdayPie(weekendTotal, weekdayTotal, summary);
  // Each side's share is the server's, divided from the unrounded sums; a
  // share over the two rounded totals read 0.0049 against 0.0051 as 0% and
  // 100% (docs/specs/report-rounding-and-aggregation.md rule 8). A backend
  // that predates the fields gets the share over its two totals.
  const legacyWeekendPercent = shareKnown ? (totalSpending > 0 ? (weekendTotal / totalSpending) * 100 : 0) : null;
  const weekendPercent =
    summary?.weekendShare !== undefined ? summary.weekendShare : legacyWeekendPercent;
  const weekdayPercent =
    summary?.weekdayShare !== undefined
      ? summary.weekdayShare
      : legacyWeekendPercent === null
        ? null
        : 100 - legacyWeekendPercent;

  // A figure in a file or an image has no tooltip, so the text itself carries
  // the marker.
  const unknownText = tc('unknownAmount.marker');
  const partialText = (label: string, total: ConvertedTotal) =>
    isComplete(total) ? label : `${label} ${tc('partialTotal.srSuffix')}`;
  const moneyText = (value: number | null) => (value === null ? unknownText : formatCurrency(value));
  const percentSuffix = (value: number | null) => showPie ? ` (${value === null ? unknownText : formatPercent(value, 1)})` : '';

  const pieData = [
    { name: t('weekendVsWeekday.weekendLabel'), value: weekendTotal, color: WEEKEND_COLOR },
    { name: t('weekendVsWeekday.weekdayLabel'), value: weekdayTotal, color: WEEKDAY_COLOR },
  ];

  const handleExportPdf = async () => {
    const { exportToPdf } = await import('@/lib/pdf-export');
    await exportToPdf({
      title: t('weekendVsWeekday.pdfTitle'),
      summaryCards: [
        { label: partialText(t('weekendVsWeekday.pdfWeekendSpending'), weekendKnown), value: formatCurrency(weekendTotal), color: '#7c3aed' },
        { label: partialText(t('weekendVsWeekday.pdfWeekdaySpending'), weekdayKnown), value: formatCurrency(weekdayTotal), color: '#2563eb' },
        { label: t('weekendVsWeekday.pdfAvgWeekend'), value: moneyText(weekendAvg), color: '#111827' },
        { label: t('weekendVsWeekday.pdfAvgWeekday'), value: moneyText(weekdayAvg), color: '#111827' },
      ],
      chartContainer: chartRef.current,
      chartLegend: [
        { color: resolvePdfColor(WEEKEND_COLOR), label: `${partialText(t('weekendVsWeekday.weekendLabel'), weekendKnown)} - ${formatCurrency(weekendTotal)}${percentSuffix(weekendPercent)}` },
        { color: resolvePdfColor(WEEKDAY_COLOR), label: `${partialText(t('weekendVsWeekday.weekdayLabel'), weekdayKnown)} - ${formatCurrency(weekdayTotal)}${percentSuffix(weekdayPercent)}` },
      ],
      filename: 'weekend-vs-weekday',
    });
  };

  // Loading and error render inside the tree below, never as an early return,
  // so the toolbar stays mounted across a reload.
  const dataUnavailable = isLoading || !!error;

  // Known parts of zero with rows left out is not an empty period.
  const hasData = weekendTotal !== 0 || weekdayTotal !== 0 || weekendCount + weekdayCount > 0 || Boolean(reportData?.excludedCount);

  return (
    <div ref={chartRef} className="space-y-6">
      {/* Summary Cards */}
      {dataUnavailable ? (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : (
      <>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="ui-rep-tile bg-purple-50 dark:bg-purple-900/20 rounded-lg p-4">
          <div className="text-sm text-purple-600 dark:text-purple-400">{t('weekendVsWeekday.weekendSpending')}</div>
          <div className="text-xl font-bold text-purple-700 dark:text-purple-300">
            <PartialTotal total={weekendKnown} displayCurrency={reportingCurrency}>
              {formatCurrency(weekendTotal)}
            </PartialTotal>
          </div>
          <div className="text-xs text-purple-500 dark:text-purple-400">
            {t('weekendVsWeekday.weekendTransactions', { count: weekendCount })}
          </div>
        </div>
        <div className="ui-rep-tile bg-blue-50 dark:bg-blue-900/20 rounded-lg p-4">
          <div className="text-sm text-blue-600 dark:text-blue-400">{t('weekendVsWeekday.weekdaySpending')}</div>
          <div className="text-xl font-bold text-blue-700 dark:text-blue-300">
            <PartialTotal total={weekdayKnown} displayCurrency={reportingCurrency}>
              {formatCurrency(weekdayTotal)}
            </PartialTotal>
          </div>
          <div className="text-xs text-blue-500 dark:text-blue-400">
            {t('weekendVsWeekday.weekdayTransactions', { count: weekdayCount })}
          </div>
        </div>
        <div className={`${CARD_CLASS} ui-rep-tile p-4`}>
          <div className="text-sm text-gray-500 dark:text-gray-400">{t('weekendVsWeekday.avgWeekendTransaction')}</div>
          <div className="text-xl font-bold text-gray-900 dark:text-gray-100">
            {weekendAvg === null ? <UnknownAmount reason="displayFx" /> : formatCurrency(weekendAvg)}
          </div>
        </div>
        <div className={`${CARD_CLASS} ui-rep-tile p-4`}>
          <div className="text-sm text-gray-500 dark:text-gray-400">{t('weekendVsWeekday.avgWeekdayTransaction')}</div>
          <div className="text-xl font-bold text-gray-900 dark:text-gray-100">
            {weekdayAvg === null ? <UnknownAmount reason="displayFx" /> : formatCurrency(weekdayAvg)}
          </div>
        </div>
      </div>
      <PartialDataNotice
        missingCurrencies={reportData?.missingCurrencies ?? []}
        excludedCount={reportData?.excludedCount ?? 0}
        displayCurrency={reportingCurrency}
      />
      </>
      )}

      {/* Controls */}
      <div className={`${CARD_CLASS} p-4`}>
        <ReportToolbar
          dateRange={
            <DateRangeSelector
              ranges={['1m', '3m', '6m', '1y']}
              value={dateRange}
              onChange={setDateRange}
              periodNav={periodNav}
            />
          }
          actions={
            <ReportToolbarActions onExportPdf={handleExportPdf} disabled={dataUnavailable} />
          }
        >
          <div
            className={`${SEGMENTED_GROUP_CLASS} flex-wrap`}
            role="group"
            aria-label={t('reportPage.viewLabel')}
          >
            {VIEW_OPTIONS.map(({ value, labelKey }) => (
              <button
                key={value}
                type="button"
                aria-pressed={viewType === value}
                className={segmentClass(viewType === value)}
                onClick={() => setViewType(value)}
              >
                {t(labelKey)}
              </button>
            ))}
          </div>
        </ReportToolbar>
      </div>

      {error ? (
        <ReportError onRetry={reload} />
      ) : isLoading ? (
        <div className={`${CARD_CLASS} p-6`}>
          <div className="space-y-4">
            <Skeleton className="h-8 w-1/3" />
            <Skeleton className="h-96 w-full" />
          </div>
        </div>
      ) : !hasData ? (
        <div className={`${CARD_CLASS} p-6`}>
          <EmptyState title={t('weekendVsWeekday.noData')} />
        </div>
      ) : viewType === 'comparison' ? (
        <div className={`${CARD_CLASS} px-2 py-4 sm:p-6`}>
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
            {t('weekendVsWeekday.weekendVsWeekdaySplit')}
          </h3>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="h-96">
              {showPie ? (
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <PieChart>
                    <Pie
                      data={pieData}
                      cx="50%"
                      cy="50%"
                      innerRadius={70}
                      outerRadius={140}
                      paddingAngle={5}
                      dataKey="value"
                    >
                      {pieData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(value) => formatCurrency(Number(value) || 0)} />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <WeekendWeekdayAmountBars data={pieData} formatCurrency={formatCurrency} formatCurrencyAxis={formatCurrencyAxis} />
              )}
            </div>
            <div className="flex flex-col justify-center space-y-4">
              <div className="flex items-center gap-4">
                <div className="w-4 h-4 rounded bg-purple-500" />
                <div className="flex-1">
                  <div className="text-sm text-gray-600 dark:text-gray-400">{t('weekendVsWeekday.weekendLabel')}</div>
                  <div className="font-medium text-gray-900 dark:text-gray-100">
                    <PartialTotal total={weekendKnown} displayCurrency={reportingCurrency}>
                      {formatCurrency(weekendTotal)}
                    </PartialTotal>{' '}
                    {showPie && (weekendPercent === null ? <UnknownAmount reason="displayFx" /> : `(${formatPercent(weekendPercent, 1)})`)}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-4">
                <div className="w-4 h-4 rounded bg-blue-500" />
                <div className="flex-1">
                  <div className="text-sm text-gray-600 dark:text-gray-400">{t('weekendVsWeekday.weekdayLabel')}</div>
                  <div className="font-medium text-gray-900 dark:text-gray-100">
                    <PartialTotal total={weekdayKnown} displayCurrency={reportingCurrency}>
                      {formatCurrency(weekdayTotal)}
                    </PartialTotal>{' '}
                    {showPie && (weekdayPercent === null ? <UnknownAmount reason="displayFx" /> : `(${formatPercent(weekdayPercent, 1)})`)}
                  </div>
                </div>
              </div>
              <div className="pt-4 border-t border-gray-200 dark:border-gray-700">
                {avgDifference === null ? null : avgDifference > 0 ? (
                  <p className="text-sm text-purple-600 dark:text-purple-400">
                    {t('weekendVsWeekday.spendMoreWeekend', { amount: formatCurrency(avgDifference) })}
                  </p>
                ) : (
                  <p className="text-sm text-blue-600 dark:text-blue-400">
                    {t('weekendVsWeekday.spendMoreWeekday', { amount: formatCurrency(Math.abs(avgDifference)) })}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : viewType === 'byDay' ? (
        <div className={`${CARD_CLASS} px-2 py-4 sm:p-6`}>
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
            {t('weekendVsWeekday.spendingByDayOfWeek')}
          </h3>
          <div className="h-96">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart data={dayData}>
                <CartesianGrid {...CHART_GRID_PROPS} />
                <XAxis dataKey="day" />
                <YAxis tickFormatter={formatCurrencyAxis} />
                <Tooltip content={<WeekendVsWeekdayTooltip formatCurrency={formatCurrency} />} />
                <Bar radius={CHART_BAR_RADIUS} dataKey="total" name={t('weekendVsWeekday.barTotalSpent')}>
                  {dayData.map((entry, index) => (
                    <Cell
                      key={`cell-${index}`}
                      fill={entry.isWeekend ? WEEKEND_COLOR : WEEKDAY_COLOR}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-4 grid grid-cols-7 gap-2">
            {dayData.map((day) => (
              <div
                key={day.day}
                className={`text-center p-2 rounded ${
                  day.isWeekend
                    ? 'bg-purple-50 dark:bg-purple-900/20'
                    : 'bg-blue-50 dark:bg-blue-900/20'
                }`}
              >
                <div className="text-xs text-gray-500 dark:text-gray-400">{day.day}</div>
                <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
                  {day.count}
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400">{t('weekendVsWeekday.txnsLabel')}</div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className={`${CARD_CLASS} px-2 py-4 sm:p-6`}>
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
            {t('weekendVsWeekday.categoryComparison')}
          </h3>
          <div className="h-[480px]">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart data={categoryComparison} layout="vertical" margin={{ left: 10 }}>
                <CartesianGrid {...CHART_GRID_PROPS_HORIZONTAL_BARS} />
                <XAxis type="number" tickFormatter={formatCurrencyAxis} />
                <YAxis type="category" dataKey="name" tick={{ fontSize: 12 }} width={80} />
                <Tooltip content={<WeekendVsWeekdayTooltip formatCurrency={formatCurrency} />} />
                <Legend />
                <Bar radius={CHART_BAR_RADIUS_HORIZONTAL} dataKey="weekendTotal" fill={WEEKEND_COLOR} name={t('weekendVsWeekday.barWeekend')} />
                <Bar radius={CHART_BAR_RADIUS_HORIZONTAL} dataKey="weekdayTotal" fill={WEEKDAY_COLOR} name={t('weekendVsWeekday.barWeekday')} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          {categoryComparison.filter((cat) => cat.breakdown?.length).map((cat) => (
            <details key={cat.categoryId} className="mt-3">
              <summary className="cursor-pointer font-medium">{cat.name}</summary>
              <table className="mt-2 w-full text-sm">
                <caption className="sr-only">{cat.name}</caption>
                <thead>
                  <tr>
                    <th scope="col" className="text-start">{t('weekendVsWeekday.viewByCategory')}</th>
                    <th scope="col" className="text-end">{t('weekendVsWeekday.barWeekend')}</th>
                    <th scope="col" className="text-end">{t('weekendVsWeekday.barWeekday')}</th>
                  </tr>
                </thead>
                <tbody>
                  {cat.breakdown?.map((row) => (
                    <tr key={row.categoryId}>
                      <th scope="row" className="text-start font-normal">{row.categoryName}</th>
                      <td className="text-end">{formatCurrency(row.weekendTotal)}</td>
                      <td className="text-end">{formatCurrency(row.weekdayTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
