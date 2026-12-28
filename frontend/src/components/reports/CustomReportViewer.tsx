'use client';

import { useState, useEffect, useMemo } from 'react';
import { useReportRouter } from '@/hooks/useReportRouter';
import toast from 'react-hot-toast';
import { ReportChart } from './ReportChart';
import { ReportDetailHeader } from '@/components/reports/ReportDetailHeader';
import { Button } from '@/components/ui/Button';
import { DateRangeSelector } from '@/components/ui/DateRangeSelector';
import { customReportsApi } from '@/lib/custom-reports';
import { categoryGroupsApi } from '@/lib/category-groups';
import { reportRowValueText } from './custom-report-value';
import { groupPieRows, type PieRow } from './custom-report-pie';
import { colourReportRows } from './custom-report-colours';
import {
  ReportViewType,
  TimeframeType,
  GroupByType,
  MetricType,
} from '@/types/custom-report';
import { useReportPeriod } from '@/hooks/useReportPeriod';
import { REPORT_PERIOD_MIN_DATE, REPORT_RANGES_SPENDING } from '@/lib/report-period';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useReportData } from '@/hooks/useReportData';
import { ReportError } from './ReportError';
import { getErrorMessage } from '@/lib/errors';
import { useTranslations } from 'next-intl';
import { EmptyState } from '@/components/ui/EmptyState';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { PartialDataNotice, partialDataNoticeText } from '@/components/reports/PartialDataNotice';
import { ProvisionalDataNotice } from '@/components/reports/ProvisionalDataNotice';
import { isComplete, reportTotal, type ConvertedTotal } from '@/lib/currency-total';
import { customReportMeasure } from '@/lib/custom-report-measure';
import { customReportDrillDownHref, savedGroupFilterBlocksDrill } from '@/lib/custom-report-links';
import { CARD_CLASS } from '@/components/ui/Card';
import { PivotTable } from './PivotTable';
import { PivotReconciliationBlock } from './PivotReconciliationBlock';
import { usePivotReconciliation } from './usePivotReconciliation';
import { RealizedGapsNote, useRealizedExplanations } from './IncomeVsExpensesRealized';
import { InvestmentGainNote } from './TradingChargesNote';
import { pivotDrillDownHrefs } from '@/lib/pivot-table';
import { pivotAxisLabel, pivotHeaderLabel } from '@/lib/pivot-labels';
import { PivotField, type PivotHeader } from '@/types/pivot';

/** The viewer's own first button: the timeframe the report was saved with. */
const SAVED_RANGE = 'saved';
const VIEWER_RANGES = [SAVED_RANGE, ...REPORT_RANGES_SPENDING] as const;

interface CustomReportViewerProps {
  reportId: string;
}

/** The id the server gives the row of lines whose category has no group. */
const NO_GROUP_ROW_ID = 'none';

export function CustomReportViewer({ reportId }: CustomReportViewerProps) {
  const t = useTranslations('reports');
  const tc = useTranslations('common');
  const router = useReportRouter();
  const { formatCurrency, formatNumber, defaultCurrency } = useNumberFormat();
  const { formatDate } = useDateFormat();
  const definition = useReportData(() => customReportsApi.getById(reportId), [reportId], {
    requestKey: reportId,
  });
  const report = definition.dataKey === reportId ? definition.data : null;
  const isLoading = definition.isLoading;
  const { dateRange, setDateRange, startDate, setStartDate, endDate, setEndDate, resolvedRange, isValid, periodNav } =
    useReportPeriod({ defaultRange: SAVED_RANGE });

  // A saved group filter is named in the register's search, which takes names.
  const hasSavedGroupFilter = (report?.filters.categoryGroupIds?.length ?? 0) > 0;
  const savedGroups = useReportData(
    async () => (hasSavedGroupFilter ? categoryGroupsApi.getAll() : []),
    [hasSavedGroupFilter],
  );

  useEffect(() => {
    if (definition.error) {
      toast.error(getErrorMessage(definition.error, t('customReportViewer.toasts.loadFailed')));
    }
  }, [definition.error, t]);

  const request = useMemo(() => {
    if (!report) return null;
    if (dateRange === SAVED_RANGE) return {};
    if (!isValid) return null;
    // Every period the reader picks is a dated one, so the chevrons can step
    // it; All Time opens on the earliest date the server accepts.
    return {
      timeframeType: TimeframeType.CUSTOM,
      startDate: resolvedRange.start || REPORT_PERIOD_MIN_DATE,
      endDate: resolvedRange.end,
    };
  }, [report, dateRange, isValid, resolvedRange]);

  const execution = useReportData(async () => {
    if (!request) return null;
    return { request, result: await customReportsApi.execute(reportId, request) };
  }, [reportId, request]);

  // Returning to a previously selected period starts a fresh execution too.
  const current = execution.data?.request === request ? execution.data : null;
  const isExecuting = !!request && (execution.isLoading || (!current && !execution.error));
  const rawResult = !isExecuting && !execution.error ? current?.result : null;
  // The server names the ungrouped row of a category-group report in English;
  // show it in the reader's language.
  const noGroupLabel = t('customReportViewer.noGroup');
  const result = useMemo(
    () =>
      rawResult && rawResult.groupBy === GroupByType.CATEGORY_GROUP
        ? {
            ...rawResult,
            data: rawResult.data.map((row) => (row.id === NO_GROUP_ROW_ID ? { ...row, label: noGroupLabel } : row)),
          }
        : rawResult,
    [rawResult, noGroupLabel],
  );

  // Into the register over the report's own filters and dates, narrowed to
  // what was clicked; a listed transaction is flashed on its page.
  const groupNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const group of savedGroups.data ?? []) names.set(group.id, group.name);
    if (rawResult?.groupBy === GroupByType.CATEGORY_GROUP) {
      for (const row of rawResult.data) if (row.id && row.id !== NO_GROUP_ROW_ID) names.set(row.id, row.label);
    }
    return names;
  }, [savedGroups.data, rawResult]);
  const drillHref = (id: string) =>
    result
      ? customReportDrillDownHref(report?.filters, result, id, {
          transferMeasure: !!report?.config.transferMeasure,
          groupNames,
        })
      : null;
  // A pivot cell opens the register narrowed by both of its headers; a figure
  // whose headers the register cannot narrow to is not a link.
  // Each pair of headers is worked out once per result, since every figure
  // asks whether it links before it is drawn.
  const reportFilters = report?.filters;
  const transferMeasure = !!report?.config.transferMeasure;
  const timeframe = result?.timeframe;
  const pivotHref = useMemo(
    () => (timeframe ? pivotDrillDownHrefs(reportFilters, timeframe, { transferMeasure, groupNames }) : () => null),
    [timeframe, reportFilters, transferMeasure, groupNames],
  );
  const handlePivotDrill = (row: PivotHeader | undefined, column: PivotHeader | undefined) => {
    const href = pivotHref(row, column);
    if (href) router.push(href);
  };

  const handleDataPointClick = (id: string) => {
    const href = drillHref(id);
    if (href) router.push(href);
  };
  // A saved group filter the search cannot say (No group beside a named
  // group, a name holding *, a search too long) keeps the rows of such a
  // report from linking; the note says why. Decided once the names are in.
  // A pivot ignores the report's grouping: what it is grouped by is its axes.
  const drillGrouping = result?.pivot
    ? [result.pivot.rows.field, result.pivot.columns.field].includes(PivotField.CATEGORY_GROUP)
      ? GroupByType.CATEGORY_GROUP
      : GroupByType.NONE
    : result?.groupBy;
  const drillBlockedByGroups =
    !!result &&
    !!savedGroups.data &&
    !!drillGrouping &&
    savedGroupFilterBlocksDrill(report?.filters, drillGrouping, groupNames);

  const rangeLabels = useMemo(
    () => ({ [SAVED_RANGE]: t('customReportViewer.useSavedTimeframe') }),
    [t],
  );

  // The headline, per metric: a count is a number, every other metric money. A
  // withheld total (a missing rate, or the row limit) is the known part, marked.
  const metric = report?.config.metric;
  const formatValue = (value: number) =>
    metric === MetricType.COUNT ? formatNumber(value, 0) : formatCurrency(value, result?.currency);
  // A plain "Total" does not say whether a both-direction figure is a signed
  // net or a sum of unsigned category amounts, so the headline names it.
  const measure = report ? customReportMeasure(report, result?.signedTotal) : null;
  const useSummaryCount = result?.signedTotal || metric === MetricType.AVERAGE;
  // Transfer lists and budget variances can carry signs independently of the headline measure.
  const isPie = result?.viewType === ReportViewType.PIE_CHART;
  const hasNegativeSlice = isPie && result.data.some(({ value }) => value !== null && value < 0);
  const mixedPie = hasNegativeSlice && result.data.some(({ value }) => value !== null && value > 0);
  // With no budget the server returns the original amounts and their shares.
  // After subtracting a plan those shares still describe the original actuals.
  const showsBudgetVariances = isPie && metric === MetricType.BUDGET_VARIANCE &&
    result.data.some(row => row.actual !== undefined || row.budgeted !== undefined);
  const signed =
    measure === 'netAmount' || measure === 'netCashMovement' || measure === 'average' || measure === 'transfersNet' ||
    mixedPie || showsBudgetVariances;
  const signedPie = isPie && (signed || hasNegativeSlice);
  const [expandedResult, setExpandedResult] = useState<typeof result>(null);
  const otherExpanded = !!result && expandedResult === result;
  const toggleOther = () => setExpandedResult(otherExpanded ? null : result);
  const legendRows = useMemo<PieRow[]>(() => {
    if (!result) return [];
    const rows = colourReportRows(result.data, signedPie);
    return isPie
      ? groupPieRows(rows, result.currency, count => t('customReportViewer.otherSlices', { count: formatNumber(count, 0) }))
      : rows.filter(item => item.value !== null).slice(0, 15);
  }, [result, signedPie, isPie, formatNumber, t]);
  const expandedGroup = otherExpanded ? legendRows.find(row => row.members) : undefined;
  // With realized gains the headline is the table's closing line (Overall
  // result, or Overall total): no movement of cash, and no net of postings.
  const realized = result?.pivot?.realized;
  const showsRealized = !!realized && realized.leftOut.length === 0;
  const closing = result?.pivot?.rows.total ?? result?.pivot?.columns.total;
  const measureLabel = showsRealized && closing?.special
    ? t(`pivot.special.${closing.special}`)
    : measure === 'average'
    ? t('customReportLabels.metric.AVERAGE')
    : measure ? t(`customReportViewer.measure.${measure}`) : null;
  const summaryTotal: ConvertedTotal | null = result
    ? (() => {
        const withheld = result.summary.total === null;
        const total = reportTotal(
          result.summary.total ?? result.summary.knownTotal ?? 0,
          withheld ? result : null,
        );
        // A withheld total is partial even if the response named no currency,
        // except when only the row limit withheld it: that is not an exclusion
        // for want of a rate, and the truncation marker below names it.
        return withheld && isComplete(total) && !result.truncated
          ? { ...total, excludedCount: 1 }
          : total;
      })()
    : null;
  // One source for the headline mark and the note, so the two cannot disagree.
  const provisionalCount = result ? (result.summary.provisionalCount ?? result.provisionalCount) : undefined;
  const truncatedOnly =
    !!result?.truncated && result.summary.total === null && !!summaryTotal && isComplete(summaryTotal);
  const notice = {
    missingCurrencies: result?.missingCurrencies ?? [],
    excludedCount: result?.excludedCount ?? 0,
    displayCurrency: result?.currency ?? defaultCurrency,
    intermediateRatePairs: result?.budgetIncomeMissingRatePairs,
  };
  const realizedExplanation = useRealizedExplanations(realized, notice, notice.displayCurrency);
  const partialExplanation = truncatedOnly
    ? t('customReportViewer.truncatedNotice')
    : notice.intermediateRatePairs?.length ? partialDataNoticeText(t, notice) ?? undefined
    : realizedExplanation.realized ? realizedExplanation.total : undefined;
  // A truncated total is partial too: the Total row (table and PDF) carries the marker.
  const partialTotal = !summaryTotal
    ? null
    : !isComplete(summaryTotal)
      ? summaryTotal
      : truncatedOnly
        ? { ...summaryTotal, excludedCount: 1 }
        : null;

  const reconciliation = usePivotReconciliation(result?.pivot?.reconciliation, result?.currency ?? defaultCurrency);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  if (!report) {
    return (
      <EmptyState
        title={t('customReportViewer.notFound')}
        action={
          <Button variant="outline" onClick={() => router.push('/reports')}>
            {t('detailHeader.backToReports')}
          </Button>
        }
      />
    );
  }

  const exportFilename = report.name.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();

  return (
    <div className="space-y-6">
      <ReportDetailHeader
        reportId={`custom/${reportId}`}
        title={report.name}
        subtitle={report.description ?? undefined}
        actions={
          <Button
            variant="outline"
            className="shrink-0"
            onClick={() => router.push(`/reports/custom/${reportId}/edit`)}
          >
            {tc('edit')}
          </Button>
        }
      />

      {/* Timeframe Override */}
      <div className={`${CARD_CLASS} p-6`}>
        <div className="flex flex-wrap items-start gap-4">
          <DateRangeSelector
            ranges={VIEWER_RANGES}
            labels={rangeLabels}
            value={dateRange}
            onChange={setDateRange}
            periodNav={periodNav}
            showCustom
            customStartDate={startDate}
            onCustomStartDateChange={setStartDate}
            customEndDate={endDate}
            onCustomEndDateChange={setEndDate}
          />
          {isExecuting && (
            <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
              <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600"></div>
              <span>{t('customReportViewer.updating')}</span>
            </div>
          )}
        </div>
      </div>

      {/* Results */}
      {isExecuting ? (
        <div className={`${CARD_CLASS} p-12`}>
          <div className="flex flex-col items-center justify-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mb-4"></div>
            <p className="text-gray-500 dark:text-gray-400">{t('customReportViewer.generating')}</p>
          </div>
        </div>
      ) : request && execution.error ? (
        <ReportError
          message={getErrorMessage(execution.error, t('customReportViewer.toasts.executeFailed'))}
          onRetry={execution.reload}
        />
      ) : result ? (
        <div className={`${CARD_CLASS} p-6`}>
          {/* Summary */}
          <div className="flex items-center justify-between mb-6">
            <div>
              <span className="text-sm text-gray-500 dark:text-gray-400">
                {/* A picked period is captioned by the navigator above; the
                    server would only call it "Custom Range". */}
                {(dateRange === SAVED_RANGE || dateRange === 'custom') && result.timeframe.label}
                {result.timeframe.startDate && result.timeframe.endDate && (
                  <span className="ml-1">
                    ({formatDate(result.timeframe.startDate)} – {formatDate(result.timeframe.endDate)})
                  </span>
                )}
              </span>
              <span className="mx-2 text-gray-300 dark:text-gray-600">|</span>
              <span className="text-sm text-gray-500 dark:text-gray-400">
                {t(`customReportLabels.viewType.${result.viewType}`)}
              </span>
            </div>
            <div className="text-right">
              {measureLabel && (
                <div className="text-sm text-gray-500 dark:text-gray-400" data-testid="report-measure">
                  {measureLabel}
                </div>
              )}
              <div className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                {/* A null total is withheld, not zero: show the part that converted
                    and mark it. The count metric's total is never null. */}
                <PartialTotal
                  total={
                    truncatedOnly
                      ? { ...(summaryTotal ?? reportTotal(0, null)), excludedCount: 1 }
                      : (summaryTotal ?? reportTotal(0, null))
                  }
                  displayCurrency={result.currency ?? defaultCurrency}
                  explanation={partialExplanation}
                  provisionalCount={provisionalCount}
                >
                  {formatValue(summaryTotal?.value ?? 0)}
                </PartialTotal>
              </div>
              <div className="text-sm text-gray-500 dark:text-gray-400">
                {t('customReportViewer.transactionCount', { count: result.summary.count })}
              </div>
            </div>
          </div>
          {result.truncated && (
            <p className="mb-4 text-xs text-amber-600 dark:text-amber-400" role="note" data-testid="truncated-notice">
              {t('customReportViewer.truncatedNotice')}
            </p>
          )}
          <div className="mb-4">
            <PartialDataNotice {...notice} />
            <ProvisionalDataNotice count={provisionalCount} />
            {realized?.leftOut.map((reason) => (
              <p
                key={reason}
                role="note"
                data-testid={`realized-left-out-${reason}`}
                className="text-sm text-gray-500 dark:text-gray-400"
              >
                {t(`pivot.realizedLeftOut.${reason}`)}
              </p>
            ))}
            {realized && <RealizedGapsNote realized={realized} />}
            {showsRealized && <InvestmentGainNote />}
          </div>

          {drillBlockedByGroups && (
            <p className="mb-2 text-xs text-gray-500 dark:text-gray-400" data-testid="drill-group-note">
              {t('customReportViewer.drillGroupFilterNote')}
            </p>
          )}

          {/* Chart */}
          {result.pivot?.grandTotal ? (
            <PivotTable
              pivot={result.pivot}
              formatValue={formatValue}
              headerLabel={(axis, header) => pivotHeaderLabel(t, tc, axis, header)}
              fieldLabel={(axis) => pivotAxisLabel(t, axis)}
              onDrill={drillBlockedByGroups ? undefined : handlePivotDrill}
              canDrill={(row, column) => pivotHref(row, column) !== null}
              title={report.name}
              exportFilename={exportFilename}
              exportSection={reconciliation?.exportSection}
            />
          ) : !result.pivot && result.data.length > 0 ? (
            <ReportChart
              viewType={result.viewType as ReportViewType}
              data={result.data}
              groupBy={result.groupBy as GroupByType}
              onDataPointClick={drillBlockedByGroups ? undefined : handleDataPointClick}
              tableColumns={result.tableColumns}
              currency={result.currency}
              metric={metric}
              totalRowValue={summaryTotal?.value}
              totalRowCount={useSummaryCount ? result.summary.count : undefined}
              partialTotal={partialTotal}
              totalLabel={measureLabel ?? undefined}
              signed={signed}
              useSignColours={signedPie}
              pieRows={isPie ? legendRows : undefined}
              onOtherClick={toggleOther}
              pieMagnitudeNote={mixedPie ? t('customReportViewer.pieMagnitudeNote') : undefined}
              reportTitle={report.name}
              exportFilename={exportFilename}
            />
          ) : (
            <div className="py-12 text-center text-gray-500 dark:text-gray-400">
              {t('customReportViewer.noData')}
            </div>
          )}

          {/* Balances stand whether or not the period has a transaction. */}
          {reconciliation && (
            <PivotReconciliationBlock
              view={reconciliation}
              exportAs={result.pivot?.grandTotal ? undefined : { title: report.name, filename: exportFilename }}
            />
          )}

          {/* Legend for pie/bar charts */}
          {(result.viewType === ReportViewType.PIE_CHART || result.viewType === ReportViewType.BAR_CHART) &&
            legendRows.length > 0 && (
              <div className="mt-6 pt-6 border-t border-gray-200 dark:border-gray-700">
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2">
                  {legendRows.map((item, index) => (
                    <button
                      key={index}
                      aria-expanded={item.members ? otherExpanded : undefined}
                      onClick={item.members ? toggleOther : () => item.id && handleDataPointClick(item.id)}
                      className="flex items-center gap-2 text-sm text-left hover:bg-gray-50 dark:hover:bg-gray-700 p-1 rounded"
                    >
                      {item.members && <span aria-hidden="true">{otherExpanded ? '▾' : '▸'}</span>}
                      <div
                        className="w-3 h-3 rounded-full flex-shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className={`text-gray-600 dark:text-gray-400 ${isPie ? 'min-w-0 break-words' : 'truncate'}`}>
                        {item.label}
                      </span>{' '}
                      {isPie && (
                        <span className="tabular-nums">
                          {reportRowValueText(t, item, formatValue, tc('unknownAmount.srLabel'))}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
                {expandedGroup?.members && (
                  <ul aria-label={expandedGroup.label} className="mt-3 space-y-1">
                    {expandedGroup.members.map((member, index) => (
                      <li key={index} className="text-sm">
                        {member.id ? (
                          <button type="button" className="text-left hover:underline" onClick={() => member.id && handleDataPointClick(member.id)}>
                            {member.label}
                          </button>
                        ) : member.label}
                        {' '}<span className="tabular-nums">{reportRowValueText(t, member, formatValue, tc('unknownAmount.srLabel'))}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
        </div>
      ) : null}
    </div>
  );
}
