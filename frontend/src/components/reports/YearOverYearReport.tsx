"use client";

import { useMemo, useRef } from "react";
import { useReportState } from "@/hooks/useReportState";
import { useTranslations } from "next-intl";
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { useReportRouter } from "@/hooks/useReportRouter";
import { endOfMonth, format } from "date-fns";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import { builtInReportsApi } from "@/lib/built-in-reports";
import { YearData } from "@/types/built-in-reports";
import { useNumberFormat } from "@/hooks/useNumberFormat";
import { useChartDateFormat } from "@/hooks/useChartDateFormat";
import { useSortableTable, compareValues } from "@/hooks/useSortableTable";
import { chartSeriesColor } from "@/lib/chart-colors";
import { resolvePdfColor } from "@/components/reports/resolve-pdf-color";
import { ReportToolbarActions } from '@/components/reports/ReportToolbarActions';
import { ChartViewToggle } from "@/components/ui/ChartViewToggle";
import { SortableHeader } from "@/components/ui/SortableHeader";
import { TH_CLASS, Th } from "@/components/ui/Table";
import { exportToCsv } from "@/lib/csv-export";
import { useReportData } from "@/hooks/useReportData";
import { ReportError } from "@/components/reports/ReportError";
import { PartialDataNotice, partialDataNoticeText } from "@/components/reports/PartialDataNotice";
import { PartialTotal } from "@/components/ui/PartialTotal";
import { UnknownAmount } from "@/components/ui/UnknownAmount";
import { reportTotal, type ConvertedTotal } from "@/lib/currency-total";
import { CHART_GRID_PROPS, CHART_TOOLTIP_CLASS } from '@/lib/chart-style';
import { CARD_CLASS } from '@/components/ui/Card';
import { DateRangeSelector } from '@/components/ui/DateRangeSelector';
import { Select } from '@/components/ui/Select';
import { YEAR_OVER_YEAR_RANGES, useYearOverYearWindow } from '@/hooks/useYearOverYearWindow';
import { YEAR_OVER_YEAR_MIN_YEAR } from '@/lib/report-period';

type YearOverYearSortField = string; // 'name' or any year as a string

type YearMetric = "income" | "expenses" | "savings";

/** The `known*` sibling the server sends beside each year total. */
const KNOWN_FIELD = {
  income: "knownIncome",
  expenses: "knownExpenses",
  savings: "knownSavings",
} as const;

/**
 * One year's figure for one metric: the part that converted, whether the server
 * knew the whole, and what to mark it with. A year's total is `null` when a row
 * of THAT year could not be converted, and another year's gap does not blank
 * it -- so a change between two years is a number only when both are known.
 */
interface YearMetricTotal {
  /** False when the server withheld the total (`null`). */
  known: boolean;
  total: ConvertedTotal;
}

/**
 * The transactions range a clicked month bar links to, or `null` when the datum
 * does not name a month.
 *
 * `payload` is optional on recharts' `BarRectangleItem`, so a click can arrive
 * without one and `Number(undefined)` is NaN -- which passes a bare
 * `< 0 || > 11` range check and makes `new Date(year, NaN, 1)` an Invalid Date
 * that `format` throws on. `Number.isInteger` rejects it. Exported because the
 * throw happens inside a React event handler, where the test harness swallows
 * it: only a direct call can hold this rule.
 */
export function monthClickRange(
  year: number,
  monthIndex: number,
): { startDate: string; endDate: string } | null {
  if (!Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11) {
    return null;
  }
  return {
    startDate: `${year}-${String(monthIndex + 1).padStart(2, "0")}-01`,
    endDate: format(endOfMonth(new Date(year, monthIndex, 1)), "yyyy-MM-dd"),
  };
}

interface YearOverYearTooltipProps {
  active?: boolean;
  /** `value` is `null` for a month the response does not carry. */
  payload?: Array<{ name: string; value: number | null; color: string }>;
  label?: string;
  formatCurrency: (value: number) => string;
}

function YearOverYearTooltip({ active, payload, label, formatCurrency }: YearOverYearTooltipProps) {
  const tCommon = useTranslations('common');
  if (active && payload && payload.length) {
    return (
      <div className={CHART_TOOLTIP_CLASS}>
        <p className="font-medium text-gray-900 dark:text-gray-100 mb-1">
          {label}
        </p>
        {payload.map((entry, index) => (
          <p key={index} className="text-sm" style={{ color: entry.color }}>
            {entry.name}:{' '}
            {typeof entry.value === 'number' ? formatCurrency(entry.value) : tCommon('unknownAmount.marker')}
          </p>
        ))}
      </div>
    );
  }
  return null;
}

export function YearOverYearReport() {
  const t = useTranslations('reports');
  const router = useReportRouter();
  const { formatCurrencyCompact: formatCurrency, formatCurrencyAxis, formatSignedPercent, defaultCurrency } =
    useNumberFormat();
  const tCommon = useTranslations('common');
  const formatChartDate = useChartDateFormat();
  const chartRef = useRef<HTMLDivElement>(null);
  const yearWindow = useYearOverYearWindow();
  const { request: yearRequest, isValid: yearWindowValid } = yearWindow;
  // Custom offers every year from the first the report can cover to this one,
  // newest first.
  const yearOptions = useMemo(
    () =>
      Array.from({ length: yearWindow.currentYear - YEAR_OVER_YEAR_MIN_YEAR + 1 }, (_, i) => {
        const year = String(yearWindow.currentYear - i);
        return { value: year, label: year };
      }),
    [yearWindow.currentYear],
  );
  const [metric, setMetric] = useReportState<"expenses" | "income" | "savings">('metric', 
    "expenses",
  );
  const [viewType, setViewType] = useReportState<'bar' | 'table'>('view', 'bar');
  const { sortField, sortDirection, handleSort } = useSortableTable<YearOverYearSortField>(
    'reports.year-over-year.table.sort',
    { field: 'name', direction: 'asc' },
  );

  const { data: response, isLoading, error, reload } = useReportData(
    () => (yearWindowValid ? builtInReportsApi.getYearOverYear(yearRequest) : Promise.resolve(null)),
    [yearRequest, yearWindowValid],
  );

  const yearData = useMemo<YearData[]>(() => response?.data ?? [], [response]);

  const years = useMemo(() => yearData.map((yd) => yd.year), [yearData]);

  const chartData = useMemo(() => {
    return Array.from({ length: 12 }, (_, monthIndex) => {
      const data: { name: string; monthIndex: number; [key: string]: number | string | null } = {
        name: formatChartDate(new Date(2000, monthIndex, 1), 'MMM'),
        monthIndex,
      };

      yearData.forEach((yd) => {
        // The server's figure as it arrives: the table and the CSV read it, so
        // it is not rounded to whole units for the bars. A month the response
        // does not carry is unknown, never a measured zero (spec rule 7): no
        // bar, a marker in the table, an empty CSV cell.
        const monthData = yd.months.find((m) => m.month === monthIndex + 1);
        data[`${yd.year}`] = monthData ? monthData[metric] : null;
      });

      return data;
    });
  }, [yearData, metric, formatChartDate]);

  const sortedTableData = useMemo(() => {
    const sorted = [...chartData];
    sorted.sort((a, b) => {
      let comparison = 0;
      if (sortField === 'name') {
        // Default to calendar order for the month column
        comparison = compareValues(a.monthIndex, b.monthIndex);
      } else {
        comparison = compareValues(a[sortField] as number, b[sortField] as number);
      }
      return sortDirection === 'asc' ? comparison : -comparison;
    });
    return sorted;
  }, [chartData, sortField, sortDirection]);

  const yearTotals = useMemo(() => {
    const totals: Record<number, Record<YearMetric, YearMetricTotal>> = {};
    const metricOf = (yd: YearData, m: YearMetric): YearMetricTotal => {
      const exact = yd.totals[m];
      // A total the server withheld is shown as the part that converted, marked
      // with the response's own gaps; a total it sent is complete.
      return exact === null
        ? { known: false, total: reportTotal(yd.totals[KNOWN_FIELD[m]], response) }
        : { known: true, total: { value: exact, missingCurrencies: [], excludedCount: 0 } };
    };

    yearData.forEach((yd) => {
      totals[yd.year] = {
        income: metricOf(yd, "income"),
        expenses: metricOf(yd, "expenses"),
        savings: metricOf(yd, "savings"),
      };
    });

    return totals;
  }, [yearData, response]);
  const reportingCurrency = response?.currency ?? defaultCurrency;
  const valueOf = (year: number, m: YearMetric) => yearTotals[year]?.[m].total.value ?? 0;
  const totalOf = (year: number, m: YearMetric): ConvertedTotal =>
    yearTotals[year]?.[m].total ?? { value: 0, missingCurrencies: [], excludedCount: 0 };
  const isKnown = (year: number, m: YearMetric) => yearTotals[year]?.[m].known ?? true;
  // A figure in a file or an image has no tooltip, so the text itself carries
  // the marker.
  const moneyText = (year: number, m: YearMetric) =>
    isKnown(year, m)
      ? formatCurrency(valueOf(year, m))
      : `${formatCurrency(valueOf(year, m))} ${tCommon("partialTotal.srSuffix")}`;

  const handleBarClick = (year: number, monthIndex: number) => {
    const range = monthClickRange(year, monthIndex);
    if (!range) return;
    router.push(
      `/transactions?startDate=${range.startDate}&endDate=${range.endDate}`,
    );
  };

  const handleExportPdf = async () => {
    const { exportToPdf } = await import("@/lib/pdf-export");

    const cards = years.map((year, index) => ({
      label: String(year),
      value: moneyText(year, metric),
      color: resolvePdfColor(chartSeriesColor(index)),
    }));

    // Build YoY change table
    const tableHeaders = [t('yearOverYear.colMetric'), ...years.slice(1).map((year, index) => t('yearOverYear.yearsCompare', { prevYear: years[index], year }))];
    const tableRows = (["income", "expenses", "savings"] as const).map((m) => {
      const label = t(`yearOverYear.${m}`);
      const cells = years.slice(1).map((_year, index) => {
        // The change between two years is a number only when both are known.
        if (!isKnown(years[index], m) || !isKnown(_year, m)) return tCommon("unknownAmount.marker");
        const prevValue = valueOf(years[index], m);
        const currValue = valueOf(_year, m);
        const change = currValue - prevValue;
        const changePercent = prevValue !== 0 ? (change / Math.abs(prevValue)) * 100 : 0;
        return `${change >= 0 ? "+" : ""}${formatCurrency(change)} (${formatSignedPercent(changePercent, 1)})`;
      });
      return [label, ...cells];
    });

    // Build yearly summary table
    const summaryHeaders = [t('yearOverYear.pdfColYear'), t('yearOverYear.pdfColIncome'), t('yearOverYear.pdfColExpenses'), t('yearOverYear.pdfColNet')];
    const summaryRows = years.map((year) => [
      String(year),
      moneyText(year, "income"),
      moneyText(year, "expenses"),
      moneyText(year, "savings"),
    ]);

    await exportToPdf({
      title: t('yearOverYear.pdfTitle'),
      subtitle: `${t(`yearOverYear.${metric}`)} | ${years[0]} - ${years[years.length - 1]}`,
      description: partialDataNoticeText(t, { missingCurrencies: response?.missingCurrencies ?? [], excludedCount: response?.excludedCount ?? 0, displayCurrency: reportingCurrency }) ?? undefined,
      summaryCards: cards,
      chartContainer: chartRef.current,
      tableData: years.length >= 2 ? { headers: tableHeaders, rows: tableRows } : undefined,
      additionalTables: [{
        title: t('yearOverYear.pdfYearlySummaryTitle'),
        headers: summaryHeaders,
        rows: summaryRows,
      }],
      filename: "year-over-year",
    });
  };

  // A chart row's figure for one year, or `null` for a month it does not carry.
  const monthCell = (row: (typeof chartData)[number], year: number): number | null => {
    const value = row[`${year}`];
    return typeof value === "number" ? value : null;
  };

  const handleExportCsv = () => {
    const headers = [t('yearOverYear.colMonth'), ...years.map(String)];
    const rows = sortedTableData.map((row) => [
      row.name,
      ...years.map((year) => monthCell(row, year)),
    ]);
    const note = partialDataNoticeText(t, { missingCurrencies: response?.missingCurrencies ?? [], excludedCount: response?.excludedCount ?? 0, displayCurrency: reportingCurrency });
    exportToCsv(`year-over-year-${metric}`, headers, note ? [...rows, [], [note]] : rows);
  };

  return (
    <div className="space-y-6">
      {/* Controls */}
      <div className={`${CARD_CLASS} p-4`}>
        <div className="flex flex-wrap gap-6 items-center">
          <DateRangeSelector
            ranges={YEAR_OVER_YEAR_RANGES}
            value={yearWindow.range}
            onChange={yearWindow.setRange}
            periodNav={yearWindow.periodNav}
            showCustom
            customFields={
              <>
                <Select
                  label={tCommon('dateRange.startYear')}
                  value={String(yearWindow.customStartYear)}
                  onChange={(e) => yearWindow.setCustomStartYear(Number(e.target.value))}
                  options={yearOptions}
                />
                <Select
                  label={tCommon('dateRange.endYear')}
                  value={String(yearWindow.customEndYear)}
                  onChange={(e) => yearWindow.setCustomEndYear(Number(e.target.value))}
                  options={yearOptions}
                />
              </>
            }
          />
          <div className="flex gap-2 items-center">
            {(["expenses", "income", "savings"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMetric(m)}
                className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors capitalize ${
                  metric === m
                    ? "bg-blue-600 text-white"
                    : "bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"
                }`}
              >
                {t(`yearOverYear.${m}`)}
              </button>
            ))}
          </div>
          {/* `ml-auto` from `sm` up only. On a phone the groups wrap onto
              lines of their own, and pushing this one to the right edge left it
              hanging under two left-aligned rows; on one line it is still the
              trailing group. */}
          <div className="flex items-center gap-3 sm:ml-auto">
            <ChartViewToggle
              value={viewType}
              onChange={(v) => setViewType(v as 'bar' | 'table')}
              options={['bar', 'table']}
            />
          </div>
          <ReportToolbarActions
            onExportPdf={handleExportPdf}
            onExportCsv={handleExportCsv}
            disabled={chartData.length === 0}
          />
        </div>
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
      ) : (
        <>

      <PartialDataNotice
        missingCurrencies={response?.missingCurrencies ?? []}
        excludedCount={response?.excludedCount ?? 0}
        displayCurrency={reportingCurrency}
      />

      {/* Year Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
        {years.map((year, index) => (
          <div
            key={year}
            className={`${CARD_CLASS} p-4`}
            style={{
              borderLeft: `4px solid ${chartSeriesColor(index)}`,
            }}
          >
            <div className="text-lg font-bold text-gray-900 dark:text-gray-100">
              {year}
            </div>
            <div className="mt-2 space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500 dark:text-gray-400">{t('yearOverYear.income')}</span>
                <span className="text-green-600 dark:text-green-400">
                  <PartialTotal total={totalOf(year, "income")} displayCurrency={reportingCurrency}>
                    {formatCurrency(valueOf(year, "income"))}
                  </PartialTotal>
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500 dark:text-gray-400">
                  {t('yearOverYear.expenses')}
                </span>
                <span className="text-red-600 dark:text-red-400">
                  <PartialTotal total={totalOf(year, "expenses")} displayCurrency={reportingCurrency}>
                    {formatCurrency(valueOf(year, "expenses"))}
                  </PartialTotal>
                </span>
              </div>
              <div className="flex justify-between pt-1 border-t border-gray-200 dark:border-gray-700">
                <span className="text-gray-500 dark:text-gray-400">{t('yearOverYear.net')}</span>
                <span
                  className={
                    valueOf(year, "savings") >= 0
                      ? "text-blue-600 dark:text-blue-400"
                      : "text-orange-600 dark:text-orange-400"
                  }
                >
                  <PartialTotal total={totalOf(year, "savings")} displayCurrency={reportingCurrency}>
                    {formatCurrency(valueOf(year, "savings"))}
                  </PartialTotal>
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Monthly Comparison Chart or Table */}
      <div ref={chartRef} className={`${CARD_CLASS} px-2 py-4 sm:p-6`}>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
          {t('yearOverYear.monthlyComparisonTitle', { metric: t(`yearOverYear.${metric}`) })}
        </h3>
        {viewType === 'table' ? (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <thead className="bg-gray-50 dark:bg-gray-900/50">
                <tr>
                  <SortableHeader<YearOverYearSortField>
                    field="name"
                    sortField={sortField}
                    sortDirection={sortDirection}
                    onSort={handleSort}
                    className={TH_CLASS}
                  >
                    {t('yearOverYear.colMonth')}
                  </SortableHeader>
                  {years.map((year, index) => (
                    <SortableHeader<YearOverYearSortField>
                      key={year}
                      field={`${year}`}
                      sortField={sortField}
                      sortDirection={sortDirection}
                      onSort={handleSort}
                      align="right"
                      className={TH_CLASS}
                    >
                      <span style={{ color: chartSeriesColor(index) }}>{year}</span>
                    </SortableHeader>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {sortedTableData.map((row) => (
                  <tr key={row.monthIndex} className="hover:bg-gray-50 dark:hover:bg-gray-700/50">
                    <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-gray-100">
                      {row.name}
                    </td>
                    {years.map((year) => {
                      const value = monthCell(row, year);
                      return (
                        <td
                          key={year}
                          className="px-4 py-3 text-right text-sm text-gray-900 dark:text-gray-100 cursor-pointer"
                          onClick={() => handleBarClick(year, row.monthIndex)}
                        >
                          {value === null ? tCommon("unknownAmount.marker") : formatCurrency(value)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-gray-50 dark:bg-gray-900/50">
                <tr>
                  <td className="px-4 py-3 text-sm font-bold text-gray-900 dark:text-gray-100">{t('yearOverYear.total')}</td>
                  {years.map((year) => (
                    <td key={year} className="px-4 py-3 text-right text-sm font-bold text-gray-900 dark:text-gray-100">
                      <PartialTotal total={totalOf(year, metric)} displayCurrency={reportingCurrency}>
                        {formatCurrency(valueOf(year, metric))}
                      </PartialTotal>
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <div className="h-96">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart
                data={chartData}
                margin={{ top: 20, right: 10, left: 0, bottom: 5 }}
              >
                <CartesianGrid {...CHART_GRID_PROPS} />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis
                  tickFormatter={formatCurrencyAxis}
                  tick={{ fontSize: 12 }}
                />
                <Tooltip content={<YearOverYearTooltip formatCurrency={formatCurrency} />} />
                <Legend />
                {years.map((year, index) => (
                  <Bar
                    key={year}
                    dataKey={`${year}`}
                    fill={chartSeriesColor(index)}
                    radius={[4, 4, 0, 0]}
                    name={`${year}`}
                    cursor="pointer"
                    onClick={(data) =>
                      handleBarClick(year, Number(data.payload?.monthIndex))
                    }
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Year-over-Year Change */}
      {years.length >= 2 && (
        <div className={`${CARD_CLASS} p-6`}>
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
            {t('yearOverYear.yearOverYearChange')}
          </h3>
          <div className="overflow-x-auto">
            <table className="min-w-full">
              <thead>
                <tr className="border-b border-gray-200 dark:border-gray-700">
                  <Th>{t('yearOverYear.colMetric')}</Th>
                  {years.slice(1).map((year, index) => (
                    <Th key={year} align="right">
                      {t('yearOverYear.yearsCompare', { prevYear: years[index], year })}
                    </Th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(["income", "expenses", "savings"] as const).map((m) => (
                  <tr
                    key={m}
                    className="border-b border-gray-200 dark:border-gray-700"
                  >
                    <td className="py-3 px-4 text-sm font-medium text-gray-900 dark:text-gray-100 capitalize">
                      {t(`yearOverYear.${m}`)}
                    </td>
                    {years.slice(1).map((year, index) => {
                      const prevYear = years[index];
                      // The change over a year whose total is unknown is not a
                      // number: the known parts of two years differ by what each
                      // left out, not by what the reader earned or spent.
                      if (!isKnown(prevYear, m) || !isKnown(year, m)) {
                        return (
                          <td key={year} className="py-3 px-4 text-right">
                            <UnknownAmount reason="displayFx" />
                          </td>
                        );
                      }
                      const prevValue = valueOf(prevYear, m);
                      const currValue = valueOf(year, m);
                      const change = currValue - prevValue;
                      const changePercent =
                        prevValue !== 0
                          ? (change / Math.abs(prevValue)) * 100
                          : 0;
                      const isPositive =
                        m === "expenses" ? change < 0 : change > 0;

                      return (
                        <td key={year} className="py-3 px-4 text-right">
                          <div
                            className={`text-sm font-medium ${
                              isPositive
                                ? "text-green-600 dark:text-green-400"
                                : "text-red-600 dark:text-red-400"
                            }`}
                          >
                            {change >= 0 ? "+" : ""}
                            {formatCurrency(change)}
                          </div>
                          <div
                            className={`text-xs ${
                              isPositive ? "text-green-500" : "text-red-500"
                            }`}
                          >
                            ({formatSignedPercent(changePercent, 1)})
                          </div>
                        </td>
                      );
                    })}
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
