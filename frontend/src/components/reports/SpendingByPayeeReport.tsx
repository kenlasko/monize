'use client';

import { amountWithShare, reportBreakdownShare } from '@/lib/report-breakdown-share';
import { useMemo, useRef } from 'react';
import { useReportState } from '@/hooks/useReportState';
import { useTranslations } from 'next-intl';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { useReportRouter } from '@/hooks/useReportRouter';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import { builtInReportsApi } from '@/lib/built-in-reports';
import { PayeeSpendingItem } from '@/types/built-in-reports';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useReportPeriod } from '@/hooks/useReportPeriod';
import { REPORT_RANGES_SPENDING } from '@/lib/report-period';
import { useReportData } from '@/hooks/useReportData';
import { useSortableTable, compareValues } from '@/hooks/useSortableTable';
import { DateRangeSelector } from '@/components/ui/DateRangeSelector';
import { ChartViewToggle } from '@/components/ui/ChartViewToggle';
import { chartSeriesColor } from '@/lib/chart-colors';
import { ReportToolbarActions } from '@/components/reports/ReportToolbarActions';
import { ReportToolbar } from '@/components/reports/ReportToolbar';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { ChartTooltipPanel } from '@/components/reports/ChartTooltip';
import { ReportError } from '@/components/reports/ReportError';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { isComplete, reportTotal } from '@/lib/currency-total';
import { exportToCsv } from '@/lib/csv-export';
import { partialDataNoticeText } from '@/components/reports/PartialDataNotice';
import type { ChartDatum } from '@/types/chart';
import { EmptyState } from '@/components/ui/EmptyState';
import { CHART_GRID_PROPS_HORIZONTAL_BARS } from '@/lib/chart-style';
import { CARD_CLASS } from '@/components/ui/Card';

type SpendingPayeeSortField = 'name' | 'value' | 'percentage';

type ChartDataItem = ChartDatum & { id: string; percentage?: number | null };

interface SpendingPayeeTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: { name: string; value: number; percentage?: number | null } }>;
  totalExpenses: number;
  formatCurrency: (value: number) => string;
  formatPercent: (value: number, decimals?: number) => string;
}

function SpendingPayeeTooltip({ active, payload, totalExpenses, formatCurrency, formatPercent }: SpendingPayeeTooltipProps) {
  if (!active || !payload || !payload.length) return null;
  const data = payload[0].payload;
  const percentage = reportBreakdownShare(data, totalExpenses);
  return (
    <ChartTooltipPanel>
      <p className="font-medium text-gray-900 dark:text-gray-100">{data.name}</p>
      <p className="text-gray-600 dark:text-gray-400">
        {amountWithShare(formatCurrency(data.value), percentage, formatPercent)}
      </p>
    </ChartTooltipPanel>
  );
}

export function SpendingByPayeeReport() {
  const t = useTranslations('reports');
  const tCommon = useTranslations('common');
  const router = useReportRouter();
  const chartRef = useRef<HTMLDivElement>(null);
  const { formatCurrencyCompact: formatCurrency, formatCurrencyAxis, formatPercent, defaultCurrency } = useNumberFormat();
  const [viewType, setViewType] = useReportState<'bar' | 'table'>('view', 'bar');
  const { dateRange, setDateRange, startDate, setStartDate, endDate, setEndDate, resolvedRange, isValid, periodNav } =
    useReportPeriod({ defaultRange: '3m' });
  const { sortField, sortDirection, handleSort } = useSortableTable<SpendingPayeeSortField>(
    'reports.spending-by-payee.table.sort',
    { field: 'value', direction: 'desc' },
  );

  const { start: rangeStart, end: rangeEnd } = resolvedRange;

  const { data: response, isLoading, error, reload } = useReportData(
    () =>
      isValid
        ? builtInReportsApi.getSpendingByPayee({
            startDate: rangeStart || undefined,
            endDate: rangeEnd,
          })
        : Promise.resolve(null),
    [isValid, rangeStart, rangeEnd],
  );

  const chartData = useMemo<ChartDataItem[]>(
    () =>
      (response?.data ?? []).map((item: PayeeSpendingItem) => ({
        id: item.payeeId || '',
        name: item.payeeName,
        value: item.total,
        percentage: item.percentage,
      })),
    [response],
  );

  // The server withholds `totalSpending` when a row could not be converted, so
  // what is shown is the part that did convert, marked as a subtotal. It is also
  // the denominator: percentages are shares of what is on screen.
  const spendingTotal = reportTotal(response?.totalSpending ?? response?.knownSpending ?? 0, response);
  const totalExpenses = spendingTotal.value;
  const reportingCurrency = response?.currency ?? defaultCurrency;

  const sortedTableData = useMemo(() => {
    const sorted = [...chartData];
    sorted.sort((a, b) => {
      let comparison = 0;
      switch (sortField) {
        case 'name':
          comparison = compareValues(a.name, b.name);
          break;
        case 'value':
          comparison = compareValues(a.value, b.value);
          break;
        case 'percentage': {
          const pa = reportBreakdownShare(a, totalExpenses);
          const pb = reportBreakdownShare(b, totalExpenses);
          comparison = compareValues(pa ?? a.value, pb ?? b.value);
          break;
        }
      }
      return sortDirection === 'asc' ? comparison : -comparison;
    });
    return sorted;
  }, [chartData, sortField, sortDirection, totalExpenses]);

  const exportTable = (amount: (value: number) => string | number) => ({
    headers: [t('spendingByPayee.csvColPayee'), t('spendingByPayee.csvColAmount'), t('spendingByPayee.csvColPercentage')],
    rows: sortedTableData.map((item) => {
      const percentage = reportBreakdownShare(item, totalExpenses);
      return [item.name, amount(item.value), percentage === null ? '' : formatPercent(percentage, 2)];
    }),
  });

  const handleExportPdf = async () => {
    const { exportToPdf } = await import('@/lib/pdf-export');
    const totalLabel = t('incomeBySource.total');
    await exportToPdf({
      title: t('spendingByPayee.pdfTitle'),
      chartContainer: chartRef.current,
      tableData: {
        ...exportTable(formatCurrency),
        totalRow: [
          isComplete(spendingTotal) ? totalLabel : `${totalLabel} ${tCommon('partialTotal.srSuffix')}`,
          formatCurrency(totalExpenses),
          '',
        ],
      },
      filename: 'spending-by-payee',
    });
  };

  const handleExportCsv = () => {
    const { headers, rows } = exportTable((value) => value);
    // Shares are over the known subtotal; the file says so, as the screen does.
    const note = partialDataNoticeText(t, { ...spendingTotal, displayCurrency: reportingCurrency });
    exportToCsv('spending-by-payee', headers, note ? [...rows, [], [note]] : rows);
  };

  const handlePayeeClick = (payeeId: string) => {
    if (payeeId) {
      const { start, end } = resolvedRange;
      router.push(`/transactions?payeeId=${payeeId}&startDate=${start}&endDate=${end}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Controls -- always rendered so focus inside DateInput survives reloads */}
      <div className={`${CARD_CLASS} p-4`}>
        <ReportToolbar
          dateRange={
            <DateRangeSelector
              ranges={REPORT_RANGES_SPENDING}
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
          view={
            <ChartViewToggle
              value={viewType}
              onChange={(v) => setViewType(v as 'bar' | 'table')}
              options={['bar', 'table']}
            />
          }
          actions={
            <ReportToolbarActions
              onExportPdf={handleExportPdf}
              onExportCsv={handleExportCsv}
              disabled={isLoading || !!error || chartData.length === 0}
            />
          }
        />
      </div>

      {/* Chart -- loading and error render here rather than in place of the
          whole report, so the controls above (and the date field being typed
          into) stay mounted across a reload. */}
      <div ref={chartRef} className={`${CARD_CLASS} px-2 py-4 sm:p-6`}>
        {error ? (
          <ReportError onRetry={reload} />
        ) : isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-8 w-1/3" />
            <Skeleton className="h-96 w-full" />
          </div>
        ) : chartData.length === 0 ? (
          <EmptyState title={t('spendingByPayee.noData')} />
        ) : viewType === 'table' ? (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-900/50">
                  <tr>
                    <SortableHeader<SpendingPayeeSortField>
                      field="name"
                      sortField={sortField}
                      sortDirection={sortDirection}
                      onSort={handleSort}
                      className="px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase"
                    >
                      {t('spendingByPayee.colPayee')}
                    </SortableHeader>
                    <SortableHeader<SpendingPayeeSortField>
                      field="value"
                      sortField={sortField}
                      sortDirection={sortDirection}
                      onSort={handleSort}
                      align="right"
                      className="px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase"
                    >
                      {t('spendingByPayee.colAmount')}
                    </SortableHeader>
                    <SortableHeader<SpendingPayeeSortField>
                      field="percentage"
                      sortField={sortField}
                      sortDirection={sortDirection}
                      onSort={handleSort}
                      align="right"
                      className="px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase"
                    >
                      {t('spendingByPayee.colPctOfTotal')}
                    </SortableHeader>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {sortedTableData.map((item, idx) => {
                    const percentage = reportBreakdownShare(item, totalExpenses);
                    return (
                      <tr
                        key={item.id || item.name}
                        className={`${item.id ? 'cursor-pointer' : ''} hover:bg-gray-50 dark:hover:bg-gray-700/50`}
                        onClick={() => item.id && handlePayeeClick(item.id)}
                      >
                        <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-gray-100">
                          <div className="flex items-center gap-2">
                            <div
                              className="w-3 h-3 rounded-full flex-shrink-0"
                              style={{ backgroundColor: chartSeriesColor(idx) }}
                            />
                            {item.name}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right text-sm text-gray-900 dark:text-gray-100">
                          {formatCurrency(item.value)}
                        </td>
                        <td className="px-4 py-3 text-right text-sm text-gray-600 dark:text-gray-400">
                          {percentage === null ? '—' : formatPercent(percentage, 1)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-gray-50 dark:bg-gray-900/50">
                  <tr>
                    <td className="px-4 py-3 text-sm font-bold text-gray-900 dark:text-gray-100">
                      {t('incomeBySource.total')}
                    </td>
                    <td className="px-4 py-3 text-right text-sm font-bold text-gray-900 dark:text-gray-100">
                      <PartialTotal total={spendingTotal} displayCurrency={reportingCurrency}>
                        {formatCurrency(totalExpenses)}
                      </PartialTotal>
                    </td>
                    <td className="px-4 py-3 text-right text-sm font-bold text-gray-900 dark:text-gray-100">{chartData.every((item) => item.percentage !== null) ? formatPercent(100, 0) : '—'}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        ) : (
          <>
            <div className="h-[500px]">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart data={chartData} layout="vertical" margin={{ left: 10, right: 10 }}>
                  <CartesianGrid {...CHART_GRID_PROPS_HORIZONTAL_BARS} />
                  <XAxis
                    type="number"
                    tickFormatter={formatCurrencyAxis}
                  />
                  <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={90} />
                  <Tooltip content={<SpendingPayeeTooltip totalExpenses={totalExpenses} formatCurrency={formatCurrency} formatPercent={formatPercent} />} />
                  <Bar
                    dataKey="value"
                    cursor="pointer"
                    onClick={(data) => data.id && handlePayeeClick(data.id)}
                    radius={[0, 4, 4, 0]}
                  >
                    {chartData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={chartSeriesColor(index)} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Total */}
            <div className="mt-6 pt-4 border-t border-gray-200 dark:border-gray-700 text-center">
              <div className="text-sm text-gray-500 dark:text-gray-400">
                {t('incomeBySource.total')}
              </div>
              <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                <PartialTotal total={spendingTotal} displayCurrency={reportingCurrency}>
                  {formatCurrency(totalExpenses)}
                </PartialTotal>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
