'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { DonutCalloutChart } from '@/components/dashboard/DonutCalloutChart';
import { ChartTooltipPanel } from '@/components/reports/ChartTooltip';
import { ReportAccountMultiSelect } from '@/components/reports/ReportAccountMultiSelect';
import { ReportError } from '@/components/reports/ReportError';
import { ReportToolbar } from '@/components/reports/ReportToolbar';
import { ReportToolbarActions } from '@/components/reports/ReportToolbarActions';
import { WeightingPartialNote } from '@/components/reports/WeightingPartialNote';
import { resolvePdfColor } from '@/components/reports/resolve-pdf-color';
import { CARD_CLASS } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { SEGMENTED_TOOLBAR_GROUP_CLASS, toolbarSegmentClass } from '@/components/ui/segmented-control';
import { useAccountPick, type AccountPickOptions } from '@/hooks/useAccountPick';
import { useAssetClassLabel } from '@/hooks/useAssetClassLabel';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useOnAutoPriceRefresh } from '@/hooks/useOnAutoPriceRefresh';
import { usePersistedAccountFilter } from '@/hooks/usePersistedAccountFilter';
import { useReportData } from '@/hooks/useReportData';
import type { AccountChoice } from '@/lib/account-choice';
import { allocationHref, parseAllocationLink, type AllocationLink } from '@/lib/allocation-link';
import { allocationRows, type AllocationRow } from '@/lib/allocation-rows';
import { exportToCsv, type CsvValue } from '@/lib/csv-export';
import { investmentsApi } from '@/lib/investments';
import { createLogger } from '@/lib/logger';
import { OTHER_SLICE_ID } from '@/lib/look-through-allocation';
import type { Account } from '@/types/account';
import type { AllocationBreakdownSlice, AllocationView } from '@/types/investment';
import { AllocationSliceList, allocationRowId } from './AllocationSliceList';

const logger = createLogger('AssetAllocationReport');

const ACCOUNTS_STORAGE_KEY = 'monize-reports-asset-allocation-accounts';
const FILENAME = 'asset-allocation';
const PICK_OPTIONS: AccountPickOptions = { mode: 'portfolio' };
const VIEWS: readonly AllocationView[] = ['security', 'assetClass', 'country'];

/**
 * The current portfolio by security, asset class or country, with what makes up
 * each slice (docs/specs/asset-allocation-report.md). Every figure is the
 * server's, from one response, so an open slice's items sum to it.
 */
export function AssetAllocationReport() {
  const t = useTranslations('reports');
  const tInvestments = useTranslations('investments');
  const { formatCurrency, formatPercent } = useNumberFormat();
  const bucketLabel = useAssetClassLabel();

  // The address says what to open. It is read once: from then on the report
  // holds the state and writes each change back, so a refresh or Back returns
  // to it.
  const searchParams = useSearchParams();
  const [link, setLink] = useState(() => parseAllocationLink(searchParams));
  const { view, slice: openSlice } = link;

  const [accounts, setAccounts] = useState<Account[]>([]);
  const update = useCallback(
    (change: Partial<AllocationLink>) => setLink((current) => ({ ...current, ...change })),
    [],
  );

  // Accounts from a link apply to this visit and leave the remembered ones be,
  // until the reader picks others: those are remembered, and the link's are gone.
  const remembered = usePersistedAccountFilter(ACCOUNTS_STORAGE_KEY, accounts, PICK_OPTIONS);
  const linkedIds = link.accountIds;
  const linkedChoice = useMemo<AccountChoice>(() => ({ accountIds: linkedIds ?? [] }), [linkedIds]);
  const chooseAccounts = (choice: AccountChoice) => {
    remembered.onChange(choice);
    update({ accountIds: null });
  };
  const linked = useAccountPick({ accounts, choice: linkedChoice, onChange: chooseAccounts, ...PICK_OPTIONS });
  const accountPick = linkedIds ? linked : remembered;
  const accountIds = accountPick.ids;

  const written = useRef(link);
  useEffect(() => {
    if (written.current === link) return;
    written.current = link;
    window.history.replaceState(null, '', allocationHref(link));
  }, [link]);

  useEffect(() => {
    investmentsApi
      .getInvestmentAccounts()
      .then(setAccounts)
      .catch((error) => logger.error('Failed to load accounts:', error));
  }, []);

  const requestKey = JSON.stringify([view, accountIds]);
  const { data, dataKey, isLoading, error, reload } = useReportData(
    () => investmentsApi.getAllocationBreakdown(view, accountIds.length > 0 ? accountIds : undefined),
    [requestKey],
    { requestKey },
  );
  useOnAutoPriceRefresh(reload);
  // An answer to another view or account filter is not shown under this one. A
  // reload of the same one that fails leaves it: it is an older valuation still.
  const breakdown = dataKey === requestKey ? data : null;

  const sliceLabel = useCallback(
    (slice: AllocationBreakdownSlice) => bucketLabel({ assetClass: slice.name, assetClassKey: slice.key }),
    [bucketLabel],
  );
  const rows = useMemo(
    () =>
      breakdown
        ? allocationRows(breakdown, {
            slice: sliceLabel,
            other: (count) =>
              breakdown.by === 'security'
                ? tInvestments('assetAllocation.otherHoldings', { count })
                : breakdown.by === 'country'
                  ? tInvestments('assetAllocation.otherCountries')
                  : tInvestments('assetAllocation.otherAssetClasses'),
          })
        : [],
    [breakdown, sliceLabel, tInvestments],
  );

  // Where to scroll once the row is on the page: the linked slice, then
  // whichever one is clicked on the donut.
  const scrollTo = useRef(link.slice);
  useEffect(() => {
    if (scrollTo.current === null || rows.length === 0) return;
    document.getElementById(allocationRowId(scrollTo.current))?.scrollIntoView?.({ block: 'start' });
    scrollTo.current = null;
  }, [rows, openSlice]);

  const chartRef = useRef<HTMLDivElement>(null);

  const holdsSlice = (row: AllocationRow) =>
    row.id === openSlice || row.smaller.some((s) => s.id === openSlice);
  const openRow = rows.find(holdsSlice) ?? null;
  const drawnRows = useMemo(() => rows.filter((row) => row.value > 0), [rows]);
  // Kept while the rows are the same: a new list makes the donut draw itself
  // again, which it must not do each time a row is opened.
  const donutSlices = useMemo(
    () =>
      drawnRows.map((row) => ({
        key: row.id,
        name: row.label,
        value: row.percentage,
        amount: row.value,
        fullName: row.detail ?? row.label,
        color: row.color,
        onClick: () => {
          scrollTo.current = row.id;
          update({ slice: row.id });
        },
      })),
    [drawnRows, update],
  );

  const currencyCode = breakdown?.currencyCode ?? '';
  const isPartial = breakdown?.valuationComplete === false;
  const totalLabel = isPartial
    ? t('partialData.knownValue')
    : t('assetAllocation.total');
  const total = breakdown ? (breakdown.totalPortfolioValue ?? breakdown.knownSubtotal ?? 0) : 0;
  const totalText = `${formatCurrency(total, currencyCode)} ${currencyCode}`;

  // Account cash is always placed; only a security says something is classified.
  const classified = breakdown?.slices.some((s) => s.items.some((i) => i.kind === 'security')) ?? false;
  const nothingClassified = view !== 'security' && !!breakdown?.unclassified && !classified;

  /** Every slice there is, the unclassified remainder last: what a file lists. */
  const allSlices = breakdown
    ? [...breakdown.slices, ...(breakdown.unclassified ? [breakdown.unclassified] : [])]
    : [];
  const fileLabel = (slice: AllocationBreakdownSlice) =>
    slice.id === OTHER_SLICE_ID ? t('assetAllocation.notClassified') : (slice.symbol ?? sliceLabel(slice));

  const notes = [
    ...(breakdown?.undrawnCashDebt
      ? [t('assetAllocation.cashDebt', { amount: formatCurrency(breakdown.undrawnCashDebt, currencyCode) })]
      : []),
    ...(breakdown && breakdown.undrawnSymbols.length > 0
      ? [t('assetAllocation.shorts', { symbols: breakdown.undrawnSymbols.join(', ') })]
      : []),
  ];
  const partialNotes =
    breakdown && isPartial
      ? [
          t('partialData.weightingIntro'),
          ...((breakdown.unpricedSymbols ?? []).length > 0
            ? [t('partialData.weightingNoPrice', { symbols: (breakdown.unpricedSymbols ?? []).join(', ') })]
            : []),
          ...((breakdown.missingRatePairs ?? []).length > 0
            ? [t('partialData.weightingNoRate', { pairs: (breakdown.missingRatePairs ?? []).join(', ') })]
            : []),
        ]
      : [];

  const itemHeaders = [
    t('assetAllocation.colSymbol'),
    view === 'security' ? t('assetAllocation.colAccount') : t('assetAllocation.colSecurity'),
    t('assetAllocation.colPortion'),
    t('assetAllocation.colShareOfSlice'),
    t('assetAllocation.colShareOfPortfolio'),
    t('assetAllocation.colFullValue'),
    t('assetAllocation.colCounted'),
  ];

  const handleExportCsv = () => {
    const csvRows: CsvValue[][] = allSlices.flatMap((slice) =>
      slice.items.map((item) => [
        fileLabel(slice),
        item.symbol,
        item.name,
        item.value,
        item.percentageOfSlice,
        item.percentageOfPortfolio,
        item.fullValue,
        item.weightPercent,
        currencyCode,
        item.reason ? t(`assetAllocation.reasons.${item.reason}`) : null,
      ]),
    );
    const footnotes = [...partialNotes, ...notes];
    exportToCsv(
      FILENAME,
      [
        t('assetAllocation.colSlice'),
        ...itemHeaders,
        t('assetAllocation.colCurrency'),
        t('assetAllocation.colReason'),
      ],
      [...csvRows, ...(footnotes.length > 0 ? [[], ...footnotes.map((note) => [note])] : [])],
    );
  };

  const handleExportPdf = async () => {
    const { exportToPdf } = await import('@/lib/pdf-export');
    // The open slice: the one inside Other when that is what is open.
    const opened = openRow
      ? openRow.slice
        ? [openRow.slice]
        : openSlice === OTHER_SLICE_ID
          ? [...openRow.smaller.flatMap((s) => (s.slice ? [s.slice] : [])), ...(openRow.unclassified ? [openRow.unclassified] : [])]
          : openRow.smaller.flatMap((s) => (s.slice && s.id === openSlice ? [s.slice] : []))
      : [];
    const legend = drawnRows.map((row) => ({
      color: resolvePdfColor(row.color),
      label: `${row.label} - ${formatCurrency(row.value, currencyCode)} (${formatPercent(row.percentage, 1)})`,
    }));
    await exportToPdf({
      title: t('page.names.asset-allocation'),
      subtitle: tInvestments(`assetAllocation.groupBy.${view}`),
      description: [...partialNotes, ...notes].join(' ') || undefined,
      summaryCards: [{ label: totalLabel, value: totalText, color: '#111827' }],
      chartContainer: drawnRows.length > 0 ? chartRef.current : null,
      chartLegend: legend,
      tableData: {
        headers: [
          t('assetAllocation.colSlice'),
          t('assetAllocation.colValue'),
          t('assetAllocation.colShareOfPortfolio'),
        ],
        rows: rows.map((row) => [
          row.detail ? `${row.label} - ${row.detail}` : row.label,
          formatCurrency(row.value, currencyCode),
          formatPercent(row.percentage, 1),
        ]),
      },
      additionalTables: opened.map((slice) => ({
        title: fileLabel(slice),
        headers: itemHeaders,
        rows: slice.items.map((item) => [
          item.symbol ?? '',
          item.name,
          formatCurrency(item.value, currencyCode),
          item.percentageOfSlice === null ? '-' : formatPercent(item.percentageOfSlice, 1),
          formatPercent(item.percentageOfPortfolio, 1),
          formatCurrency(item.fullValue, currencyCode),
          formatPercent(item.weightPercent, 1),
        ]),
      })),
      filename: FILENAME,
    });
  };

  const isEmpty = rows.length === 0 && !isPartial && notes.length === 0;

  return (
    <div className="space-y-6">
      <div className={`${CARD_CLASS} p-4`}>
        <ReportToolbar
          account={
            <ReportAccountMultiSelect pick={accountPick} className="w-full sm:w-48" />
          }
          view={
            <div role="group" aria-label={t('assetAllocation.viewLabel')} className={SEGMENTED_TOOLBAR_GROUP_CLASS}>
              {VIEWS.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={view === option}
                  onClick={() => update({ view: option, slice: null })}
                  className={toolbarSegmentClass(view === option)}
                >
                  {tInvestments(`assetAllocation.groupBy.${option}`)}
                </button>
              ))}
            </div>
          }
          actions={
            <ReportToolbarActions
              onRefreshComplete={reload}
              onExportCsv={handleExportCsv}
              onExportPdf={handleExportPdf}
              disabled={!breakdown || isLoading || rows.length === 0}
            />
          }
        />
      </div>

      {error && !breakdown ? (
        <ReportError onRetry={reload} />
      ) : !breakdown ? (
        <div className={`${CARD_CLASS} p-6 space-y-4`} data-testid="allocation-loading">
          <Skeleton className="h-8 w-1/3" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : isEmpty ? (
        <div className={`${CARD_CLASS} p-8 text-center`}>
          <p className="text-gray-500 dark:text-gray-400">{t('assetAllocation.noData')}</p>
        </div>
      ) : (
        <>
          <div ref={chartRef} className={`${CARD_CLASS} p-3 sm:p-6 flex flex-col`}>
            <p className="text-sm text-gray-500 dark:text-gray-400">{totalLabel}</p>
            <p className="mb-2 text-xl font-bold text-gray-900 dark:text-gray-100">{totalText}</p>
            <WeightingPartialNote result={breakdown} />
            {notes.map((note) => (
              <p key={note} className="text-xs text-gray-600 dark:text-gray-400">
                {note}
              </p>
            ))}
            {nothingClassified && (
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {view === 'country'
                  ? t('assetAllocation.noneClassifiedCountry')
                  : t('assetAllocation.noneClassifiedAssetClass')}
              </p>
            )}
            {drawnRows.length > 0 && (
              <div className="flex min-h-[260px] flex-col sm:min-h-[420px]">
                <DonutCalloutChart
                  slices={donutSlices}
                  view="callouts"
                  label={tInvestments('assetAllocation.title')}
                  formatValue={(share, slice) =>
                    `${formatCurrency(slice.amount, currencyCode)} (${formatPercent(share, 1)})`
                  }
                  renderTooltip={(slice) => (
                    <ChartTooltipPanel>
                      <p className="font-medium text-gray-900 dark:text-gray-100">{slice.fullName}</p>
                      <p className="text-sm text-gray-600 dark:text-gray-400">
                        {formatCurrency(slice.amount, currencyCode)} ({formatPercent(slice.value, 1)})
                      </p>
                    </ChartTooltipPanel>
                  )}
                />
              </div>
            )}
          </div>

          {openSlice !== null && openRow === null && (
            <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
              {t('assetAllocation.sliceNotFound')}
            </p>
          )}

          {rows.length > 0 && (
            <div className={`${CARD_CLASS} overflow-hidden`}>
              <AllocationSliceList
                view={view}
                rows={rows}
                currencyCode={currencyCode}
                openSlice={openSlice}
                onToggle={(id) => update({ slice: nextOpenSlice(id, openSlice, rows) })}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * What is open after `id` is clicked: `id` itself, or nothing when it was open.
 * Closing a slice inside Other leaves Other open; closing Other closes both.
 */
function nextOpenSlice(id: string, openSlice: string | null, rows: readonly AllocationRow[]): string | null {
  const other = rows.find((row) => row.id === OTHER_SLICE_ID);
  const insideOther = (slice: string | null) => !!other?.smaller.some((s) => s.id === slice);
  if (id === openSlice) return insideOther(id) ? OTHER_SLICE_ID : null;
  return id === OTHER_SLICE_ID && insideOther(openSlice) ? null : id;
}
