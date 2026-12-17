'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { gainLossColor, moneyDecimalsForCurrency, sumMoney } from '@/lib/format';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
} from 'recharts';
import { budgetsApi } from '@/lib/budgets';
import { chartColors } from '@/lib/chart-colors';
import type { Budget, SavingsRatePoint } from '@/types/budget';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { usePartialTotalNote } from '@/hooks/usePartialTotalNote';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useChartMonthFormat } from '@/hooks/useChartMonthFormat';
import { ReportToolbarActions } from '@/components/reports/ReportToolbarActions';
import { ReportToolbar } from '@/components/reports/ReportToolbar';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { CAPTION_CLASS, CellLabel, PHONE_HEADER_CLASS } from '@/components/ui/Table';
import type {
  SortColumn as TableSortColumn,
  SortColumnsByField as TableSortColumnsByField,
} from '@/components/ui/Table';
import { useSortableTable, compareValues } from '@/hooks/useSortableTable';
import { useReportData } from '@/hooks/useReportData';
import { ReportError } from '@/components/reports/ReportError';
import { createLogger } from '@/lib/logger';
import { EmptyState } from '@/components/ui/EmptyState';
import { CHART_GRID_PROPS, CHART_TOOLTIP_CLASS } from '@/lib/chart-style';
import { ChartActiveDot } from '@/components/ui/ChartActiveDot';
import { CARD_CLASS } from '@/components/ui/Card';
import { DateRangeSelector } from '@/components/ui/DateRangeSelector';
import { useReportPeriod } from '@/hooks/useReportPeriod';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { REPORT_RANGES_MONTHLY } from '@/lib/report-period';
import { budgetReportMonths } from '@/lib/budget-report-months';

const logger = createLogger('SavingsRateReport');

type SavingsRateSortField = 'month' | 'income' | 'expenses' | 'savings' | 'rate';

/**
 * One sortable column of the monthly-breakdown table. The five are declared
 * once and rendered by BOTH header rows -- the column header row (from `sm`
 * up) and the phone sort strip -- so the two can never list different fields.
 *
 * The field is still named `month` because it is the COLUMN's identity (and the
 * key a stored sort preference was written under); what it sorts on is the
 * point's `monthKey`.
 */
interface SortColumn extends TableSortColumn<SavingsRateSortField, 'right'> {
  /**
   * The last column carries no right padding, exactly as it does today. This
   * flag is the ONE place that is decided: the header cell and the body cell
   * both read it (`headerClass` / `cellPadding`), so reordering the list
   * cannot leave the two disagreeing about which column drops its `pr-4`.
   */
  last?: boolean;
}

/**
 * The record both header rows are built from, keyed by sort field.
 *
 * The key is tied to the entry's own `field`, which a plain
 * `Record<SavingsRateSortField, SortColumn>` does not do: that forces an entry
 * to EXIST for every member of the union but lets it name a different one, so
 * `expenses: { field: 'income', label: colExpenses }` type-checks. Both header
 * rows would then render two controls keyed `income` (a duplicate React key),
 * tapping "Expenses" would sort by Income, and "Expenses" would be unsortable
 * -- none of which a test comparing header LABELS can see, because the labels
 * stay right. Here it is a compile error instead.
 */
type SortColumnsByField = TableSortColumnsByField<SavingsRateSortField, SortColumn>;

// Today's header cell, unchanged.
const headerClass = (col: SortColumn) =>
  col.last
    ? 'py-2 font-medium text-gray-500 dark:text-gray-400'
    : 'py-2 pr-4 font-medium text-gray-500 dark:text-gray-400';

// Today's body cell padding, restored from `sm` up and absent below it (the
// wrapped row supplies the vertical inset and the grid does the spacing).
const cellPadding = (col: SortColumn) => (col.last ? 'sm:py-2' : 'sm:py-2 sm:pr-4');

// The same sort controls in the phone strip: a wrapped row of compact chips.
// Column alignment means nothing there -- the column header row is hidden and
// each data row is a grid -- so every control is left-aligned and self-naming.
// The border is what says "tappable" here: there is no hover on a touch screen,
// and the strip sits directly on the card, whose background this already is --
// so the border is the whole of the affordance. The shared
// `PHONE_HEADER_CLASS` keeps this strip identical to its sibling reports.
// A money (or rate) cell inside a wrapped row: no padding of its own below
// `sm` and this table's own from `sm` up, which each cell adds through
// `cellPadding` so "which column is last" stays decided in one place. Smaller
// type on phones so a seven-figure amount still fits a third of the width.
//
// `whitespace-nowrap` is the one property here that is NOT phone-only, and it
// is deliberate: `formatCurrencyCompact` groups thousands, and a locale that
// groups them with a space (`1 234 567 zł`) could otherwise break a figure in
// the middle at any width -- so the ban holds above `sm` too. That is the
// single respect in which the desktop cell differs from today's.
//
// The budget was measured on a hand-written CSS replica in Chromium, at the
// insets this table really gets on a phone (the report page's `px-4` plus the
// card's `p-4`): the three equal tracks are 77px at 320px and 101px at 390px,
// which holds a seven-figure `pl-PL` amount (`1 234 567 zł`, 77px at
// `text-xs`) at both widths, and a six-figure one with room to spare.
//
// The unit is part of that budget, and it is not always a symbol:
// `formatCurrencyCompact` asks for `narrowSymbol`, which falls back to the ISO
// code where a currency has none (`1 439 000 CHF`, 89px). A seven-figure
// amount in such a currency overflows the third track by 12px at 320px and
// reopens the wrapper's sideways scroll; at 390px it fits. That is the
// deliberate failure, not a missed case: right alignment is not a containment
// device -- a nowrap amount longer than its track overflows past the end edge
// whatever `text-align` says -- and `overflow-hidden` here would silently cut
// a figure, which is worse than a crowded one or an honest scroll. (Today,
// before this layout, the same reader scrolled at every width: the five-column
// table is 470px wide in that 256px box.)
//
// The caption inside the cell wraps even though the cell does not: `white-space`
// is inherited, so `CellLabel` takes `whitespace-normal` back for itself (a
// caption with no space in it, `[XX-Expenses-XX]` in the pseudo-locale, once
// overflowed the third track by 20px at 320px -- the very scroll this layout
// removes). A number must not break; a caption may.
const MONEY_CELL = 'p-0 text-right text-xs whitespace-nowrap sm:table-cell sm:text-sm';

export function SavingsRateReport() {
  const t = useTranslations('reports');
  const { formatCurrencyCompact: formatCurrency, formatPercent, formatPercentTrimmed } = useNumberFormat();
  const { noteFor, cellFor } = usePartialTotalNote();
  // Two month formatters, because a month column and a month axis are not the
  // same surface: the column follows the user's date-format preference like
  // every other date in the table, the axis localizes the month name like every
  // other chart. `useChartMonthFormat` explains the split.
  const { formatMonth } = useDateFormat();
  const formatChartMonth = useChartMonthFormat();
  const chartRef = useRef<HTMLDivElement>(null);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [selectedBudgetId, setSelectedBudgetId] = useState<string>('');
  const { dateRange, setDateRange, startDate, setStartDate, endDate, setEndDate, resolvedRange, isValid, periodNav } =
    useReportPeriod({ defaultRange: '1y', alignment: 'month' });
  const reportMonths = useMemo(
    () => (isValid ? budgetReportMonths(resolvedRange) : null),
    [isValid, resolvedRange],
  );
  const startMonth = reportMonths?.startMonth;
  const endMonth = reportMonths?.endMonth;
  // The last month's rate is the CURRENT one only while the period ends this
  // month; a stepped-back period's last month is just its latest.
  const thisMonth = useFinancialToday().slice(0, 7);
  const endsThisMonth = endMonth === undefined || endMonth >= thisMonth;
  const lastRateLabel = endsThisMonth ? t('savingsRate.currentRate') : t('savingsRate.latestRate');
  const [targetRate, setTargetRate] = useState(20);
  const { sortField, sortDirection, handleSort } = useSortableTable<SavingsRateSortField>(
    'reports.savings-rate.sort',
    { field: 'month', direction: 'asc' },
  );

  const { data: response, isLoading, error, reload } = useReportData(
    () =>
      selectedBudgetId && endMonth
        ? budgetsApi.getSavingsRate(selectedBudgetId, { startMonth, endMonth })
        : Promise.resolve(null),
    [selectedBudgetId, startMonth, endMonth],
  );

  const data = useMemo<SavingsRatePoint[]>(() => response ?? [], [response]);

  const sortedData = useMemo(() => {
    const sorted = [...data];
    sorted.sort((a, b) => {
      let comparison = 0;
      switch (sortField) {
        case 'month':
          // The KEY, not a rendered label: `YYYY-MM` sorts chronologically as
          // a string, while the server's old `Mmm YYYY` sorted alphabetically
          // (Apr, Aug, Dec, Feb, Jan...) and differently per language.
          comparison = compareValues(a.monthKey, b.monthKey);
          break;
        case 'income':
          comparison = compareValues(a.income, b.income);
          break;
        case 'expenses':
          comparison = compareValues(a.expenses, b.expenses);
          break;
        case 'savings':
          comparison = compareValues(a.savings, b.savings);
          break;
        case 'rate':
          comparison = compareValues(a.savingsRate, b.savingsRate);
          break;
      }
      // An unknown value sorts last in either direction, as `compareValues` says.
      if (sortField === 'rate' && (a.savingsRate === null || b.savingsRate === null)) return comparison;
      return sortDirection === 'asc' ? comparison : -comparison;
    });
    return sorted;
  }, [data, sortField, sortDirection]);

  // The five sortable columns, keyed by field so the record is exhaustive:
  // adding a member to `SavingsRateSortField` is a compile error here rather
  // than a body cell that renders `undefined` in place of its padding.
  const columns: SortColumnsByField = {
    month: { field: 'month', label: t('savingsRate.colMonth') },
    income: { field: 'income', label: t('savingsRate.colIncome'), align: 'right' },
    expenses: { field: 'expenses', label: t('savingsRate.colExpenses'), align: 'right' },
    savings: { field: 'savings', label: t('savingsRate.colSavings'), align: 'right' },
    rate: { field: 'rate', label: t('savingsRate.colRate'), align: 'right', last: true },
  };

  // Their order, rendered by BOTH header rows and matched by the cells' DOM
  // order. DERIVED from the record rather than re-listed: a hand-written list
  // beside an exhaustive record is not exhaustive, so a field added to the
  // union would compile and still ship with no sort control in either header.
  // The record's declaration order is the column order. Every body cell takes
  // its `sm`-and-up padding from the same record, so the header and the cells
  // cannot disagree about which column is last and drops its right padding.
  const sortColumns: readonly SortColumn[] = Object.values(columns);

  useEffect(() => {
    const loadBudgets = async () => {
      try {
        const budgetList = await budgetsApi.getAll();
        setBudgets(budgetList);
        const active = budgetList.find((b) => b.isActive);
        if (active) {
          setSelectedBudgetId(active.id);
        } else if (budgetList.length > 0) {
          setSelectedBudgetId(budgetList[0].id);
        }
      } catch (error) {
        logger.error('Failed to load budgets:', error);
      }
    };
    loadBudgets();
  }, []);

  // An unknown month makes the average unknown, not smaller: `null` renders
  // as unknown (#2365). A window with no data keeps its known zero.
  const ratesKnown = data.every((p) => p.savingsRate !== null);
  const avgRate = data.length === 0
    ? 0
    : ratesKnown
      ? data.reduce((s, p) => s + (p.savingsRate as number), 0) / data.length
      : null;
  const currentRate = data.length > 0 ? data[data.length - 1].savingsRate : 0;
  const withheldText = t('savingsRate.rateWithheld');
  const rateText = (rate: number | null) =>
    rate === null ? '\u2014' : formatPercent(rate, 1);
  const rateFigure = (rate: number | null) =>
    rate === null ? <UnknownAmount reasonText={withheldText} /> : formatPercent(rate, 1);
  // Money summed exactly at the budget currency's places, never as a running
  // float: All Time can add up hundreds of months.
  const budgetCurrency = budgets.find((b) => b.id === selectedBudgetId)?.currencyCode;
  const totalSaved = sumMoney(
    data.map((p) => p.savings),
    moneyDecimalsForCurrency(budgetCurrency),
  );
  // The months whose figures are subtotals make Total Saved a subtotal too.
  const totalSavedParts = {
    value: totalSaved,
    missingCurrencies: [],
    excludedCount: data.filter((p) => p.valuationComplete === false).length,
  };
  const subtotalOf = (point: SavingsRatePoint, value: number) => ({
    value,
    missingCurrencies: [],
    excludedCount: point.valuationComplete === false ? 1 : 0,
  });
  const meetsTarget = currentRate !== null && currentRate >= targetRate;

  const handleExportPdf = async () => {
    const { exportToPdf } = await import('@/lib/pdf-export');
    await exportToPdf({
      title: t('savingsRate.pdfTitle'),
      summaryCards: [
        { label: endsThisMonth ? t('savingsRate.pdfCurrentRate') : t('savingsRate.latestRate'), value: rateText(currentRate), note: currentRate === null ? withheldText : undefined, color: currentRate === null ? '#6b7280' : meetsTarget ? '#16a34a' : '#dc2626' },
        { label: t('savingsRate.pdfAverageRate'), value: rateText(avgRate), note: avgRate === null ? withheldText : undefined, color: '#111827' },
        { label: t('savingsRate.pdfTargetRate'), value: `${formatPercentTrimmed(targetRate)}`, color: '#2563eb' },
        { label: t('savingsRate.pdfTotalSaved'), value: formatCurrency(totalSaved), note: noteFor(totalSavedParts), color: totalSaved >= 0 ? '#16a34a' : '#dc2626' },
      ],
      chartContainer: chartRef.current,
      additionalTables: data.length > 0 ? [{
        title: t('savingsRate.pdfBreakdownTitle'),
        headers: [
          t('savingsRate.pdfColMonth'),
          t('savingsRate.pdfColIncome'),
          t('savingsRate.pdfColExpenses'),
          t('savingsRate.pdfColSavings'),
          t('savingsRate.pdfColRate'),
        ],
        rows: data.map((point) => [
          formatMonth(point.monthKey),
          cellFor(formatCurrency(point.income), subtotalOf(point, point.income)),
          cellFor(formatCurrency(point.expenses), subtotalOf(point, point.expenses)),
          cellFor(formatCurrency(point.savings), subtotalOf(point, point.savings)),
          point.savingsRate === null ? `\u2014 (${withheldText})` : formatPercent(point.savingsRate, 1),
        ]),
      }] : undefined,
      filename: 'savings-rate',
    });
  };


  // Until the budget list arrives there is no toolbar, and so no date field
  // to lose; afterwards the load and error render inside the one tree below.
  if (budgets.length === 0 && isLoading) {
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
          {t('savingsRate.noBudgets')}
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
      >
        <div className="flex items-center gap-2">
          <label className="text-sm text-gray-600 dark:text-gray-400 whitespace-nowrap">{t('savingsRate.targetLabel')}</label>
          <select
            value={targetRate}
            onChange={(e) => setTargetRate(Number(e.target.value))}
            className="px-2 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
          >
            <option value={10}>10%</option>
            <option value={15}>15%</option>
            <option value={20}>20%</option>
            <option value={25}>25%</option>
            <option value={30}>30%</option>
            <option value={50}>50%</option>
          </select>
        </div>
      </ReportToolbar>
    </div>
  );

  return (
    <div ref={chartRef} className="space-y-6">
      {/* Controls */}
      {controls}

      {error ? (
        <ReportError onRetry={reload} />
      ) : isLoading ? (
        <div className={`${CARD_CLASS} p-6`}>
          <Skeleton className="h-64 w-full" />
        </div>
      ) : (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className={`${CARD_CLASS} ui-rep-tile p-4 text-center`}>
              <p className="text-xs text-gray-500 dark:text-gray-400">{lastRateLabel}</p>
              <p className={`text-2xl font-bold ${currentRate === null ? 'text-gray-500 dark:text-gray-400' : meetsTarget ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                {rateFigure(currentRate)}
              </p>
            </div>
            <div className={`${CARD_CLASS} ui-rep-tile p-4 text-center`}>
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('savingsRate.averageRate')}</p>
              <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                {rateFigure(avgRate)}
              </p>
            </div>
            <div className={`${CARD_CLASS} ui-rep-tile p-4 text-center`}>
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('savingsRate.targetRate')}</p>
              <p className="text-2xl font-bold text-blue-600 dark:text-blue-400">
                {formatPercentTrimmed(targetRate)}
              </p>
            </div>
            <div className={`${CARD_CLASS} ui-rep-tile p-4 text-center`}>
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('savingsRate.totalSaved')}</p>
              <p className={`text-2xl font-bold ${gainLossColor(totalSaved)}`}>
                <PartialTotal total={totalSavedParts} displayCurrency={budgetCurrency ?? ''}>
                  {formatCurrency(totalSaved)}
                </PartialTotal>
              </p>
            </div>
          </div>

          {/* Chart */}
          <div className={`${CARD_CLASS} px-2 py-4 sm:p-6`}>
            {data.length === 0 ? (
              <EmptyState title={t('savingsRate.noData')} />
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
                    <YAxis
                      tickFormatter={(v) => `${formatPercentTrimmed(v)}`}
                      tick={{ fontSize: 12 }}
                      domain={['auto', 'auto']}
                    />
                    {/* A withheld month has a null value; Recharts drops it, and its tooltip with it, unless told otherwise. */}
                    <Tooltip
                      filterNull={false}
                      content={({ active, payload, label }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const point = payload[0]?.payload as SavingsRatePoint | undefined;
                        if (!point) return null;
                        return (
                          <div className={CHART_TOOLTIP_CLASS}>
                            <p className="text-sm font-medium text-gray-900 dark:text-gray-100 mb-1">{formatChartMonth(String(label))}</p>
                            <p className="text-sm text-gray-600 dark:text-gray-400">{t('savingsRate.tooltipIncome', { amount: cellFor(formatCurrency(point.income), subtotalOf(point, point.income)) })}</p>
                            <p className="text-sm text-gray-600 dark:text-gray-400">{t('savingsRate.tooltipExpenses', { amount: cellFor(formatCurrency(point.expenses), subtotalOf(point, point.expenses)) })}</p>
                            <p className="text-sm text-gray-600 dark:text-gray-400">{t('savingsRate.tooltipSavings', { amount: cellFor(formatCurrency(point.savings), subtotalOf(point, point.savings)) })}</p>
                            {point.savingsRate === null ? (
                              <p className="text-sm text-gray-600 dark:text-gray-400">{withheldText}</p>
                            ) : (
                              <p className={`text-sm font-medium ${point.savingsRate >= targetRate ? 'text-green-600' : 'text-red-600'}`}>
                                {t('savingsRate.tooltipRate', { rate: point.savingsRate.toFixed(1) })}
                              </p>
                            )}
                          </div>
                        );
                      }}
                    />
                    <Legend />
                    <ReferenceLine
                      y={targetRate}
                      stroke={chartColors.primary}
                      strokeDasharray="3 3"
                      label={{ value: t('savingsRate.targetPrefix', { rate: targetRate }), position: 'right', fill: chartColors.primary, fontSize: 11 }}
                    />
                    <ReferenceLine y={0} stroke={chartColors.axis} />
                    <Line
                      activeDot={ChartActiveDot}
                      type="monotone"
                      dataKey="savingsRate"
                      stroke={chartColors.income}
                      strokeWidth={2}
                      dot={{ r: 4 }}
                      name={t('savingsRate.seriesSavingsRate')}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Monthly breakdown table */}
          {data.length > 0 && (
            <div className={`${CARD_CLASS} p-4 sm:p-6`}>
              <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-3">{t('savingsRate.monthlyBreakdown')}</h3>
              {/* Below `sm` the table becomes a block and each row wraps into a
                  three-column grid so all five columns fit a phone without a
                  horizontal scroll, on two lines: the month, its savings and its
                  income share line 1; the savings rate (spanning the first two
                  tracks) and the expenses share line 2. Each derived figure sits
                  under the figure it derives from -- rate under savings, expenses
                  under income -- and the month is the one cell allowed to wrap,
                  since a compact amount never may. No column is dropped, and no
                  figure is truncated -- an amount wider than its track overflows
                  the end edge and reopens the wrapper's scroll, which `MONEY_CELL`
                  measures and argues for. From `sm` up it is the
                  ordinary table: each cell restores this table's own `py-2 pr-4`
                  (and the Rate column's bare `py-2`) through `cellPadding`, and a
                  Chromium replica renders it pixel-identically to today at 800px.
                  The one deliberate difference above `sm` is `whitespace-nowrap`
                  on the figures, for the reason `MONEY_CELL` gives. The sort
                  controls survive as their own phone-only header row, because the
                  column header row that carries them on desktop is hidden there.

                  Two costs of restyling one tree, both deliberate. Changing the
                  display roles drops the table semantics below `sm`, which is why
                  the roles are restated explicitly and every figure carries a
                  `CellLabel` naming its column -- the month needs none, being the
                  row's identity rather than one of its figures. And the phone
                  reading order differs from the DOM order, which is the desktop
                  column order the grid placement overrides visually. Both are
                  properties of the mechanism, not of this table. */}
              <div className="overflow-x-auto">
                <table role="table" className="block min-w-full text-sm sm:table">
                  <thead role="rowgroup" className="block sm:table-header-group">
                    {/* Phone sort strip: the same five controls, wrapped. */}
                    <tr role="row" className="flex flex-wrap gap-x-2 gap-y-1 pb-2 border-b border-gray-200 dark:border-gray-700 sm:hidden">
                      {sortColumns.map((col) => (
                        <SortableHeader<SavingsRateSortField>
                          key={col.field}
                          field={col.field}
                          sortField={sortField}
                          sortDirection={sortDirection}
                          onSort={handleSort}
                          className={PHONE_HEADER_CLASS}
                        >
                          {col.label}
                        </SortableHeader>
                      ))}
                    </tr>
                    <tr role="row" className="hidden border-b border-gray-200 dark:border-gray-700 sm:table-row">
                      {sortColumns.map((col) => (
                        <SortableHeader<SavingsRateSortField>
                          key={col.field}
                          field={col.field}
                          sortField={sortField}
                          sortDirection={sortDirection}
                          onSort={handleSort}
                          align={col.align}
                          className={headerClass(col)}
                        >
                          {col.label}
                        </SortableHeader>
                      ))}
                    </tr>
                  </thead>
                  <tbody role="rowgroup" className="block sm:table-row-group">
                    {sortedData.map((point) => (
                      <tr
                        key={point.monthKey}
                        role="row"
                        className="grid grid-cols-3 items-start gap-x-3 gap-y-1.5 py-2 border-b border-gray-100 dark:border-gray-700/50 sm:table-row sm:py-0"
                      >
                        <td role="cell" className={`col-start-1 row-start-1 p-0 text-gray-900 dark:text-gray-100 sm:table-cell ${cellPadding(columns.month)}`}>{formatMonth(point.monthKey)}</td>
                        <td role="cell" className={`col-start-3 row-start-1 text-gray-600 dark:text-gray-400 ${cellPadding(columns.income)} ${MONEY_CELL}`}>
                          <CellLabel className={CAPTION_CLASS}>{t('savingsRate.colIncome')}</CellLabel>
                          <PartialTotal total={subtotalOf(point, point.income)} displayCurrency={budgetCurrency ?? ''}>{formatCurrency(point.income)}</PartialTotal>
                        </td>
                        <td role="cell" className={`col-start-3 row-start-2 text-gray-600 dark:text-gray-400 ${cellPadding(columns.expenses)} ${MONEY_CELL}`}>
                          <CellLabel className={CAPTION_CLASS}>{t('savingsRate.colExpenses')}</CellLabel>
                          <PartialTotal total={subtotalOf(point, point.expenses)} displayCurrency={budgetCurrency ?? ''}>{formatCurrency(point.expenses)}</PartialTotal>
                        </td>
                        {/* Savings takes the middle of line 1 beside the month:
                            it is the figure the row is read for. */}
                        <td role="cell" className={`col-start-2 row-start-1 font-medium ${gainLossColor(point.savings)} ${cellPadding(columns.savings)} ${MONEY_CELL}`}>
                          <CellLabel className={CAPTION_CLASS}>{t('savingsRate.colSavings')}</CellLabel>
                          <PartialTotal total={subtotalOf(point, point.savings)} displayCurrency={budgetCurrency ?? ''}>{formatCurrency(point.savings)}</PartialTotal>
                        </td>
                        {/* The rate spans the first two tracks so it has room
                            beneath the savings it is derived from; right-aligned,
                            it ends under that figure. */}
                        <td role="cell" className={`col-start-1 col-span-2 row-start-2 font-medium ${point.savingsRate === null ? 'text-gray-500 dark:text-gray-400' : point.savingsRate >= targetRate ? 'text-green-600 dark:text-green-400' : point.savingsRate >= 0 ? 'text-yellow-600 dark:text-yellow-400' : 'text-red-600 dark:text-red-400'} ${cellPadding(columns.rate)} ${MONEY_CELL}`}>
                          <CellLabel className={CAPTION_CLASS}>{t('savingsRate.colRate')}</CellLabel>
                          {rateFigure(point.savingsRate)}
                        </td>
                      </tr>
                    ))}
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
