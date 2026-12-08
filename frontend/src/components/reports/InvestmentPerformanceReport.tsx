'use client';

import { useState, useMemo, useRef, useCallback } from 'react';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import {
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { investmentsApi } from '@/lib/investments';
import { MarketIndex, PortfolioSummary } from '@/types/investment';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { useMarketIndexPicker } from '@/hooks/useMarketIndexPicker';
import { Account } from '@/types/account';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useExchangeRates } from '@/hooks/useExchangeRates';
import { CHART_COLOURS } from '@/lib/chart-colours';
import { gainLossColor } from '@/lib/format';
import { ReportToolbarActions } from '@/components/reports/ReportToolbarActions';
import { ReportAccountMultiSelect } from '@/components/reports/ReportAccountMultiSelect';
import { SecurityComparisonChart, SecurityComparisonChartHandle } from '@/components/reports/SecurityComparisonChart';
import { PortfolioReturnChart } from '@/components/reports/PortfolioReturnChart';
import { DateRangeSelector } from '@/components/ui/DateRangeSelector';
import { useReportPeriod } from '@/hooks/useReportPeriod';
import { REPORT_RANGES_MARKET } from '@/lib/report-period';
import { useReportPeriodPortfolioWindow } from '@/hooks/usePortfolioRangeWindow';
import { previousCalendarDay } from '@/components/investments/portfolio-change-baseline';
import { withheldPeriodCause } from '@/components/investments/portfolio-period-result';
import { usePortfolioPeriodResult } from '@/hooks/usePortfolioPeriodResult';
import { useSecurityPeriodResults } from '@/hooks/useSecurityPeriodResults';
import { useDateFormat } from '@/hooks/useDateFormat';
import { type SortColumn, type SortColumnsByField } from '@/components/ui/Table';
import { useSortableTable } from '@/hooks/useSortableTable';
import { useReportData } from '@/hooks/useReportData';
import { usePersistedAccountFilter } from '@/hooks/usePersistedAccountFilter';
import { ReportError } from '@/components/reports/ReportError';
import { aggregateHoldingsBySecurity } from '@/lib/aggregate-holdings';
import { useTranslations } from 'next-intl';
import { useMainAccountName } from '@/hooks/useMainAccountName';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import { summaryFigure } from '@/lib/portfolio-headline';
import { usePartialTotalNote } from '@/hooks/usePartialTotalNote';
import { useWithheldReason } from '@/hooks/useWithheldReason';
import {
  partialTotalFor,
  portfolioPartialTotal,
  type PortfolioCompleteness,
} from '@/lib/net-worth-completeness';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  SEGMENTED_GROUP_CLASS,
  SEGMENTED_TOOLBAR_GROUP_CLASS,
  segmentClass,
  toolbarSegmentClass,
} from '@/components/ui/segmented-control';
import { InvestmentPerformanceHoldingsTable } from '@/components/reports/InvestmentPerformanceHoldingsTable';
import {
  buildPerformanceRows,
  sortPerformanceRows,
  type HoldingsSortField,
} from '@/components/reports/investment-performance-rows';
import { CHART_TOOLTIP_CLASS } from '@/lib/chart-style';
import { TWR_SERIES_MAX_ACCOUNTS } from '@/lib/constants';
import { CARD_CLASS } from '@/components/ui/Card';

const ACCOUNTS_STORAGE_KEY = 'monize-reports-investment-performance-accounts';

// The comparison endpoint caps `securityIds` at 20 (`@ArrayMaxSize(20)` on
// `PerformanceComparisonQueryDto`): sending more returns 400 and the whole chart
// falls into its error state. A portfolio of 21+ securities plots only its 20
// largest holdings by market value, and a note says so.
const PERFORMANCE_CHART_MAX_SECURITIES = 20;

/** What the Performance view's chart plots; `portfolio` is the default. */
type PerformanceChartMode = 'portfolio' | 'account' | 'security';
const PERFORMANCE_CHART_MODES: readonly PerformanceChartMode[] = ['portfolio', 'account', 'security'];

interface AllocationTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: { name: string; value: number; percentage: number } }>;
  formatCurrencyFull: (value: number) => string;
  formatPlainPercent: (value: number, decimals?: number) => string;
}

function AllocationTooltip({ active, payload, formatCurrencyFull, formatPlainPercent }: AllocationTooltipProps) {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    return (
      <div className={CHART_TOOLTIP_CLASS}>
        <p className="font-medium text-gray-900 dark:text-gray-100">{data.name}</p>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          {formatCurrencyFull(data.value)} ({formatPlainPercent(data.percentage, 1)})
        </p>
      </div>
    );
  }
  return null;
}

export function InvestmentPerformanceReport() {
  const t = useTranslations('reports');
  const ti = useTranslations('investments');
  const { formatDate } = useDateFormat();
  const mainAccountName = useMainAccountName();
  const {
    formatCurrency: formatCurrencyFull,
    formatPercent: formatPlainPercent,
    formatShareQuantity,
    formatSignedPercent,
  } = useNumberFormat();
  const { defaultCurrency } = useExchangeRates();
  const chartRef = useRef<HTMLDivElement>(null);
  // The comparison chart owns its own fetched series, colours and chart DOM, so
  // its PDF export is delegated to this handle (matching SecurityPerformanceReport).
  const comparisonExportRef = useRef<SecurityComparisonChartHandle>(null);
  // Whether that chart (its own request) holds the current selection's answer.
  const [comparisonExportable, setComparisonExportable] = useState(false);
  // Persisted so the report opens on the accounts the user last chose.
  // Accounts arrive with the data below, so stale IDs are pruned there.
  const [selectedAccountIds, setSelectedAccountIds, pruneAccountFilter] =
    usePersistedAccountFilter(ACCOUNTS_STORAGE_KEY);
  const [reloadKey, setReloadKey] = useState(0);
  const [viewType, setViewType] = useState<'performance' | 'allocation'>('performance');
  const [chartMode, setChartMode] = useState<PerformanceChartMode>('portfolio');
  // The report's window, persisted like the other report ranges. It governs
  // the chart, the Gain/Loss and Return cards and the table's period columns,
  // so it is shown in both views. It is a calendar period the chevrons step
  // (`docs/specs/report-period-navigation.md`), unlike the Investments page's
  // rolling windows (`docs/specs/investment-performance-report-period.md`).
  const {
    dateRange: perfRange,
    setDateRange: setPerfRange,
    resolvedRange: perfResolvedRange,
    startDate: perfCustomStart,
    setStartDate: setPerfCustomStart,
    endDate: perfCustomEnd,
    setEndDate: setPerfCustomEnd,
    offset: perfOffset,
    periodNav: perfPeriodNav,
    isValid: perfDatesEntered,
  } = useReportPeriod({
    defaultRange: '1y',
    storageKey: 'reports.investment-performance.range',
  });
  // A Custom window with a date missing or its dates reversed is not a window:
  // nothing is asked until the reader corrects it (Portfolio Value's rule).
  const perfWindowValid =
    perfRange !== 'custom' || (perfDatesEntered && perfCustomStart <= perfCustomEnd);
  // A calendar period, measured from the close before it opens; asked as a
  // dated window except 1D on today and All (`reportPeriodPortfolioWindow`).
  const { range: perfRequestRange, window: perfWindow } = useReportPeriodPortfolioWindow({
    range: perfRange,
    offset: perfOffset,
    period: perfResolvedRange,
  });
  // The window's figures are a day's move for 1D, from the prior close; the
  // series a value chart falls back to is widened to a week, which a return
  // line would rebase a week earlier than the column beside it. The chart is
  // drawn over the same two closes instead.
  const chartStart = perfRequestRange === '1d' ? previousCalendarDay(perfWindow.end) : perfWindow.start;
  const isSingleAccount = selectedAccountIds.length === 1;
  const { sortField, sortDirection, handleSort } = useSortableTable<HoldingsSortField>(
    'reports.investment-performance.holdings.sort',
    { field: 'marketValue', direction: 'desc' },
  );

  const columns: SortColumnsByField<
    HoldingsSortField,
    SortColumn<HoldingsSortField>
  > = {
    symbol: { field: 'symbol', label: t('investmentPerformance.colSecurity') },
    quantity: { field: 'quantity', label: t('investmentPerformance.colShares'), align: 'right' },
    averageCost: { field: 'averageCost', label: t('investmentPerformance.colAvgCost'), align: 'right' },
    currentPrice: { field: 'currentPrice', label: t('investmentPerformance.colCurrentPrice'), align: 'right' },
    marketValue: { field: 'marketValue', label: t('investmentPerformance.colMarketValue'), align: 'right' },
    gainLoss: { field: 'gainLoss', label: t('investmentPerformance.colGainLoss'), align: 'right' },
    gainLossPercent: { field: 'gainLossPercent', label: t('investmentPerformance.colReturn'), align: 'right' },
    priceChangePercent: { field: 'priceChangePercent', label: t('investmentPerformance.colPriceChange'), align: 'right' },
  };

  const { data: response, isLoading, error, reload } = useReportData(
    async () => {
      const [portfolioData, accountsData] = await Promise.all([
        investmentsApi.getPortfolioSummary(selectedAccountIds.length > 0 ? selectedAccountIds : undefined),
        investmentsApi.getInvestmentAccounts(),
      ]);
      return { portfolio: portfolioData, accounts: accountsData };
    },
    [selectedAccountIds, reloadKey],
  );

  // The benchmark catalog, loaded on its own: it only feeds the optional index
  // picker, so a failure hides that control instead of failing the report.
  const { data: indexCatalog, error: indexCatalogError } = useReportData(
    () => investmentsApi.getMarketIndexes(),
    [],
  );
  const marketIndexes = useMemo<MarketIndex[]>(() => indexCatalog ?? [], [indexCatalog]);
  // Benchmarks overlaid on whichever chart the Performance view shows, the
  // same picker and dashed lines as the Security Performance report.
  const { indexOptions, selectedIndexCodes, setSelectedIndexCodes, activeIndexCodes } =
    useMarketIndexPicker(marketIndexes);

  const portfolio = useMemo<PortfolioSummary | null>(
    () => response?.portfolio ?? null,
    [response],
  );
  const accounts = useMemo<Account[]>(() => response?.accounts ?? [], [response]);
  // Accounts load alongside the portfolio, so the persisted filter can only be
  // pruned of deleted accounts here, once the list is known.
  pruneAccountFilter(accounts);

  const formatPercent = (value: number) => formatSignedPercent(value);

  // When a single account is selected, show summary values in that account's native currency
  // (per-account totals are in native currency; top-level totals are converted to default)
  const selectedAccount = isSingleAccount
    ? accounts.find((a) => a.id === selectedAccountIds[0])
    : undefined;
  const summaryCurrency = selectedAccount?.currencyCode || defaultCurrency;
  const isForeignSummary = summaryCurrency !== defaultCurrency;

  // The window's figures, asked exactly as the Investments page asks: the same
  // accounts, and one account's own currency when one is selected. Nothing is
  // asked until the accounts are known, or a single account's request would
  // first go out in the wrong currency.
  const periodRequest = {
    range: perfRequestRange,
    startDate: perfWindow.start,
    periodStartDate: perfWindow.periodStart,
    endDate: perfWindow.end,
    accountIds: selectedAccountIds.length > 0 ? selectedAccountIds.join(',') : undefined,
    displayCurrency: selectedAccount?.currencyCode,
    reloadKey,
    skip: response === null || !perfWindowValid,
  };
  // The cards: the Investments page's own figure for the window.
  const { periodResult, failed: periodFailed } = usePortfolioPeriodResult({
    ...periodRequest,
    hasSeries: true,
  });
  // The rows: the same figure split by security.
  const securityPeriod = useSecurityPeriodResults(periodRequest);

  // Derive native-currency summary from holdingsByAccount when a single account is selected
  const summaryValues = useMemo(() => {
    if (!portfolio) return null;
    if (isSingleAccount && portfolio.holdingsByAccount.length > 0) {
      // Use per-account totals (native currency) instead of converted top-level totals
      let totalMarketValue = 0;
      let totalCashBalance = 0;
      let totalCostBasis = 0;
      let unpricedHoldingsCount = 0;
      for (const acct of portfolio.holdingsByAccount) {
        totalMarketValue += acct.totalMarketValue;
        totalCashBalance += acct.cashBalance;
        totalCostBasis += acct.totalCostBasis;
        unpricedHoldingsCount += acct.unpricedHoldingsCount ?? 0;
      }
      // The server's one rounding of the accounts' exact sums where it sent
      // one; an older backend's readings are added here (INV-REPORT-005).
      const own = portfolio.accountCurrencyTotals;
      const sharedCurrency = own && portfolio.holdingsByAccount.every((a) => a.currencyCode === own.currencyCode);
      const totalPortfolioValue = sharedCurrency ? own.knownPortfolioValue : totalMarketValue + totalCashBalance;
      if (sharedCurrency) totalCostBasis = own.knownCostBasis;
      // Completeness from the SAME accounts that supplied the figures: their
      // totals are in the account's own currency, a different conversion from
      // the summary's.
      const completeness: PortfolioCompleteness = {
        valuationComplete: portfolio.holdingsByAccount.every((a) => a.valuationComplete !== false),
        fxComplete: portfolio.holdingsByAccount.every((a) => a.fxComplete !== false),
        pricesComplete: portfolio.holdingsByAccount.every((a) => a.pricesComplete !== false),
        missingRatePairs: [...new Set(portfolio.holdingsByAccount.flatMap((a) => a.missingRatePairs ?? []))],
        unpricedHoldingsCount,
      };
      return {
        totalPortfolioValue,
        totalCostBasis,
        valueTotal: portfolioPartialTotal(totalPortfolioValue, completeness),
        costTotal: partialTotalFor(totalCostBasis, completeness.fxComplete, completeness.missingRatePairs),
      };
    }
    // All accounts: use the backend-converted totals (already in default currency)
    // A withheld total (null) prints as its known subtotal, each marked partial
    // from ITS OWN total: the value from the value aggregate, the cost from the
    // cost aggregate. Unknown outright is null, never 0.
    const valueTotal = summaryFigure(portfolio, 'portfolioValue');
    // An older backend sends no subtotals; the cost is then short only of a
    // cost with no rate, which is `fxComplete` alone.
    const costTotal =
      portfolio.knownCostBasisSubtotal === undefined
        ? portfolio.totalCostBasis === null
          ? null
          : partialTotalFor(portfolio.totalCostBasis, portfolio.fxComplete, portfolio.missingRatePairs)
        : summaryFigure(portfolio, 'costBasis');
    return {
      totalPortfolioValue: valueTotal?.value ?? null,
      totalCostBasis: costTotal?.value ?? null,
      valueTotal,
      costTotal,
    };
  }, [portfolio, isSingleAccount]);

  const { noteFor } = usePartialTotalNote();
  const withheldReason = useWithheldReason();
  // The value leaves out what could not be priced or converted; the cost basis
  // counts every holding and is short only of a cost with no rate.
  const valuePartial = summaryValues?.valueTotal ?? null;
  const costPartial = summaryValues?.costTotal ?? null;

  const fmtSummary = (value: number | null) => {
    if (value === null) return t('investmentPerformance.na');
    if (isForeignSummary) {
      return `${formatCurrencyFull(value, summaryCurrency)} ${summaryCurrency}`;
    }
    return formatCurrencyFull(value);
  };

  // The window's gain and return, as the Investments page's "Portfolio
  // performance" card prints them. Withheld is "N/A" with its cause, never a
  // zero and never the all-time figure in its place.
  const periodPnl = periodResult?.investmentPnl ?? null;
  const periodReturn = periodResult?.investmentReturnPercent ?? null;
  const periodCause =
    periodResult && periodPnl === null
      ? withheldPeriodCause([periodResult.investedReasons ?? []])
      : null;
  const periodNote = periodFailed
    ? t('investmentPerformance.periodLoadFailed')
    : periodCause
      ? ti(`portfolioPerformance.reasons.${periodCause}` as Parameters<typeof ti>[0])
      : undefined;
  const measuredFrom = periodResult?.startPriceDate
    ? t('investmentPerformance.measuredFromClose', { date: formatDate(periodResult.startPriceDate) })
    : undefined;
  const fmtPeriod = (value: number) => {
    const currency = periodResult?.currency ?? summaryCurrency;
    const amount = `${value >= 0 ? '+' : ''}${formatCurrencyFull(value, currency)}`;
    return currency !== defaultCurrency ? `${amount} ${currency}` : amount;
  };

  const fmtHolding = (value: number | null, currencyCode: string) => {
    if (value === null) return t('investmentPerformance.na');
    if (currencyCode && currencyCode !== defaultCurrency) {
      return `${formatCurrencyFull(value, currencyCode)} ${currencyCode}`;
    }
    return formatCurrencyFull(value);
  };

  const accountNameById = useMemo(() => {
    const map = new Map<string, string>();
    accounts.forEach((a) => map.set(a.id, mainAccountName(a.name)));
    return map;
  }, [accounts, mainAccountName]);

  // The accounts the by-account chart draws one line each: the ones the filter
  // names, or every investment account when it names none.
  // A brokerage and its cash sibling are one scope on the server, so a sibling
  // is drawn as its brokerage, once.
  const returnAccountIds = useMemo(() => {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const named = selectedAccountIds.length > 0 ? selectedAccountIds : accounts.map((a) => a.id);
    const asBrokerage = named.map((id) => {
      const account = byId.get(id);
      return account?.accountSubType === 'INVESTMENT_CASH' && account.linkedAccountId
        ? account.linkedAccountId
        : id;
    });
    return [...new Set(asBrokerage)];
  }, [selectedAccountIds, accounts]);
  // `investments-twr-series?groupBy=account` values one scope per account, so it
  // caps the accounts it is asked for; a reader with more draws the first of
  // them, and a note says so.
  const drawnReturnAccountIds = useMemo(
    () => returnAccountIds.slice(0, TWR_SERIES_MAX_ACCOUNTS),
    [returnAccountIds],
  );
  const accountNameOf = useCallback(
    (accountId: string) => accountNameById.get(accountId) ?? accountId,
    [accountNameById],
  );

  // Today's holdings beside the window's figures, plus every position the
  // window measured that has since been sold.
  const holdingRows = useMemo(
    () =>
      portfolio
        ? sortPerformanceRows(
            buildPerformanceRows(portfolio.holdings, securityPeriod.results),
            sortField,
            sortDirection,
          )
        : [],
    [portfolio, securityPeriod.results, sortField, sortDirection],
  );

  const allocationData = useMemo(() => {
    if (!portfolio) return [];
    return portfolio.allocation.map((item, index) => ({
      ...item,
      color: item.color || CHART_COLOURS[index % CHART_COLOURS.length],
    }));
  }, [portfolio]);

  // Every distinct security the selected accounts currently hold. Deduped so a
  // security held in two accounts is one line, not two identical ones, and in a
  // stable order (holdings order) independent of the table's user-chosen sort.
  // `getPortfolioSummary` is already fetched with `selectedAccountIds`, so this
  // is the selected scope's holdings -- the account filter reaches the chart
  // through the data, not a second request key.
  const heldSecurityIds = useMemo(() => {
    if (!portfolio) return [];
    return [...new Set(portfolio.holdings.map((h) => h.securityId))];
  }, [portfolio]);

  // The securities actually plotted: capped at the backend's 20 so a 21+
  // security portfolio does not 400 the whole chart. When capped, the survivors
  // are the 20 largest holdings by market value (aggregated across accounts, so
  // a security split over two accounts is weighed by its combined value), kept
  // in the same stable order as `heldSecurityIds`.
  const performanceSecurityIds = useMemo(() => {
    if (heldSecurityIds.length <= PERFORMANCE_CHART_MAX_SECURITIES) {
      return heldSecurityIds;
    }
    const topIds = new Set(
      [...aggregateHoldingsBySecurity(portfolio!.holdings)]
        .sort((a, b) => (b.marketValue ?? 0) - (a.marketValue ?? 0))
        .slice(0, PERFORMANCE_CHART_MAX_SECURITIES)
        .map((h) => h.securityId),
    );
    return heldSecurityIds.filter((id) => topIds.has(id));
  }, [heldSecurityIds, portfolio]);

  // True when more securities are held than the chart can plot, so the note
  // telling the reader only the largest are shown renders.
  const isPerformanceChartCapped =
    heldSecurityIds.length > performanceSecurityIds.length;

  const fmtSecurityPeriod = (value: number) => {
    const currency = securityPeriod.results?.currency ?? defaultCurrency;
    const amount = `${value >= 0 ? '+' : ''}${formatCurrencyFull(value, currency)}`;
    return currency !== defaultCurrency ? `${amount} ${currency}` : amount;
  };

  const handleExportPdf = async () => {
    // The Performance view plots percent return with the chart's own colours and
    // series legend; only the chart handle can draw that legend correctly, so it
    // owns the export (the report's holdings-value legend would match nothing).
    if (viewType === 'performance') {
      await comparisonExportRef.current?.exportPdf();
      return;
    }

    const { exportToPdf } = await import('@/lib/pdf-export');

    const cards = summaryValues ? [
      { label: t('investmentPerformance.totalValue'), value: fmtSummary(summaryValues.totalPortfolioValue), color: '#111827', note: valuePartial ? noteFor(valuePartial) : undefined },
      { label: t('investmentPerformance.costBasis'), value: fmtSummary(summaryValues.totalCostBasis), color: '#111827', note: costPartial ? noteFor(costPartial) : undefined },
      { label: t('investmentPerformance.periodGainLoss'), value: periodPnl === null ? t('investmentPerformance.na') : fmtPeriod(periodPnl), color: periodPnl === null ? '#6b7280' : periodPnl >= 0 ? '#16a34a' : '#dc2626', note: periodNote ?? measuredFrom },
      { label: t('investmentPerformance.return'), value: periodReturn === null ? t('investmentPerformance.na') : formatPercent(periodReturn), color: periodReturn === null ? '#6b7280' : periodReturn >= 0 ? '#16a34a' : '#dc2626', note: periodNote ?? measuredFrom },
    ] : undefined;

    const headers = Object.values(columns).map((column) => column.label);
    const na = t('investmentPerformance.na');
    const periodPercent = (value: number | null | undefined) =>
      value == null ? na : formatPercent(value);
    const rows = holdingRows.map((h) => [
      t('investmentPerformance.pdfSecurity', {
        symbol: h.symbol ?? t('investmentPerformance.unknownSecurity'),
        name: h.name ?? '',
      }),
      formatShareQuantity(h.quantity),
      fmtHolding(h.averageCost, h.currencyCode),
      fmtHolding(h.currentPrice, h.currencyCode),
      fmtHolding(h.marketValue, h.currencyCode),
      h.period?.investmentPnl == null ? na : fmtSecurityPeriod(h.period.investmentPnl),
      periodPercent(h.period?.investmentReturnPercent),
      periodPercent(h.period?.priceChangePercent),
    ]);

    // The Allocation donut's legend, from the same data the donut draws.
    const legendItems = allocationData.map((item) => ({
      color: item.color,
      label: `${item.name} - ${formatCurrencyFull(item.value)}`,
    }));

    await exportToPdf({
      title: t('investmentPerformance.pdfTitle'),
      summaryCards: cards,
      chartContainer: chartRef.current,
      chartLegend: legendItems.length > 0 ? legendItems : undefined,
      tableData: rows.length > 0 ? { headers, rows } : undefined,
      filename: 'investment-performance',
    });
  };

  // The load and the error are drawn inside the one tree below, so the
  // controls (and a Custom date being typed) survive a reload; only a loaded
  // portfolio with nothing in it replaces the report.
  const ready = !error && !(isLoading && response === null);
  const hasHoldings = !!portfolio && !!summaryValues && portfolio.holdings.length > 0;
  if (ready && !hasHoldings) {
    return (
      <div className={`${CARD_CLASS} p-6`}>
        <EmptyState title={t('investmentPerformance.noHoldings')} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {ready && summaryValues && (
        <>
      {/* Portfolio Summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className={`${CARD_CLASS} ui-rep-tile p-4`}>
          <div className="text-sm text-gray-500 dark:text-gray-400">{t('investmentPerformance.totalValue')}</div>
          <div className="text-xl font-bold text-gray-900 dark:text-gray-100">
            {valuePartial === null ? (
              <UnknownAmount
                reasonText={portfolio ? withheldReason(portfolio, 'portfolioValue') : t('investmentPerformance.na')}
              />
            ) : (
              <PartialTotal total={valuePartial} displayCurrency={summaryCurrency}>
                {fmtSummary(summaryValues.totalPortfolioValue)}
              </PartialTotal>
            )}
          </div>
        </div>
        <div className={`${CARD_CLASS} ui-rep-tile p-4`}>
          <div className="text-sm text-gray-500 dark:text-gray-400">{t('investmentPerformance.costBasis')}</div>
          <div className="text-xl font-bold text-gray-900 dark:text-gray-100">
            {costPartial === null ? (
              <UnknownAmount
                reasonText={portfolio ? withheldReason(portfolio, 'costBasis') : t('investmentPerformance.na')}
              />
            ) : (
              <PartialTotal total={costPartial} displayCurrency={summaryCurrency}>
                {fmtSummary(summaryValues.totalCostBasis)}
              </PartialTotal>
            )}
          </div>
        </div>
        <div className={`${CARD_CLASS} ui-rep-tile p-4`} data-testid="period-gain-card">
          <div className="text-sm text-gray-500 dark:text-gray-400">{t('investmentPerformance.periodGainLoss')}</div>
          <div className={`text-xl font-bold ${periodPnl === null ? 'text-gray-500 dark:text-gray-400' : gainLossColor(periodPnl)}`}>
            {periodResult === null && !periodFailed ? (
              <Skeleton className="h-7 w-24" />
            ) : periodPnl === null ? (
              t('investmentPerformance.na')
            ) : (
              fmtPeriod(periodPnl)
            )}
          </div>
          {(periodNote ?? measuredFrom) && (
            <div className={`text-xs ${periodNote ? 'text-amber-700 dark:text-amber-300' : 'text-gray-500 dark:text-gray-400'}`}>
              {periodNote ?? measuredFrom}
            </div>
          )}
        </div>
        <div className={`${CARD_CLASS} ui-rep-tile p-4`} data-testid="period-return-card">
          <div className="text-sm text-gray-500 dark:text-gray-400">{t('investmentPerformance.return')}</div>
          <div className={`text-xl font-bold ${periodReturn === null ? 'text-gray-500 dark:text-gray-400' : gainLossColor(periodReturn)}`}>
            {periodResult === null && !periodFailed ? (
              <Skeleton className="h-7 w-20" />
            ) : periodReturn === null ? (
              t('investmentPerformance.na')
            ) : (
              formatPercent(periodReturn)
            )}
          </div>
          {(periodNote ?? measuredFrom) && (
            <div className={`text-xs ${periodNote ? 'text-amber-700 dark:text-amber-300' : 'text-gray-500 dark:text-gray-400'}`}>
              {periodNote ?? measuredFrom}
            </div>
          )}
        </div>
      </div>
        </>
      )}

      {/* Controls */}
      <div className={`${CARD_CLASS} p-4`}>
        <div className="flex flex-wrap gap-4 items-center justify-between">
          <div className="flex flex-wrap gap-2">
            <ReportAccountMultiSelect
              accounts={accounts}
              value={selectedAccountIds}
              onChange={setSelectedAccountIds}
            />
            {viewType === 'performance' && !indexCatalogError && indexOptions.length > 0 && (
              <div className="w-full sm:w-auto sm:min-w-[250px]">
                <MultiSelect
                  ariaLabel={t('securityPerformance.selectIndexesPlaceholder')}
                  options={indexOptions}
                  value={selectedIndexCodes}
                  onChange={setSelectedIndexCodes}
                  placeholder={t('securityPerformance.selectIndexesPlaceholder')}
                  sizeToLongestOption
                />
              </div>
            )}
          </div>
          <div className={SEGMENTED_GROUP_CLASS} role="group" aria-label={t('reportPage.viewLabel')}>
            <button
              type="button"
              onClick={() => setViewType('performance')}
              aria-pressed={viewType === 'performance'}
              className={segmentClass(viewType === 'performance')}
            >
              {t('investmentPerformance.viewHoldings')}
            </button>
            <button
              type="button"
              onClick={() => setViewType('allocation')}
              aria-pressed={viewType === 'allocation'}
              className={segmentClass(viewType === 'allocation')}
            >
              {t('investmentPerformance.viewAllocation')}
            </button>
          </div>
        </div>
        {/* The chart's window and the export belong to the toolbar, not to the
            chart: the range selector used to sit loose above the chart, outside
            the card every other control is in, and the export shared a row it
            was pushed off the right of on a phone. Stacked below `sm`, so the
            export is a full-width line under the window it exports; one row
            from `sm` up, export at the trailing edge whether or not the
            allocation view has hidden the window. */}
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <DateRangeSelector
            ranges={REPORT_RANGES_MARKET}
            // Only `all` needs translating; the rest are locale-neutral
            // abbreviations `formatLabel` handles.
            labels={{ all: t('investmentPerformance.rangeAll') }}
            value={perfRange}
            onChange={setPerfRange}
            periodNav={perfPeriodNav}
            showCustom
            customStartDate={perfCustomStart}
            onCustomStartDateChange={setPerfCustomStart}
            customEndDate={perfCustomEnd}
            onCustomEndDateChange={setPerfCustomEnd}
            activeColour="bg-blue-600"
            size="sm"
          />
          <ReportToolbarActions
            onRefreshComplete={() => setReloadKey((k) => k + 1)}
            onExportPdf={handleExportPdf}
            // Both requests feed the export; the chart's only its own view.
            disabled={isLoading || !!error || (viewType === 'performance' && !comparisonExportable)}
          />
        </div>
      </div>

      {error ? (
        <ReportError onRetry={reload} />
      ) : !ready ? (
        <div className={`${CARD_CLASS} p-6`}>
          <div className="space-y-4">
            <Skeleton className="h-8 w-1/3" />
            <Skeleton className="h-64 w-full" />
          </div>
        </div>
      ) : (
        <>
      <div ref={chartRef}>
      {viewType === 'performance' ? (
        <>
          {/* Historical performance over the selected window. Portfolio is the
              invested part's time-weighted return as one line, unaffected by
              deposits and withdrawals; By account draws one such line per
              account; By security is one cumulative-return line per held
              security. The composition question lives under Allocation. Each
              chart owns its own fetch, keyed on its scope and the window, and
              renders the server's percent-return series with its null and
              withheld handling intact. */}
          <div className="mb-3 flex justify-end">
            <div className={SEGMENTED_TOOLBAR_GROUP_CLASS} role="group" aria-label={t('investmentPerformance.chartModeLabel')}>
              {PERFORMANCE_CHART_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setChartMode(mode)}
                  aria-pressed={chartMode === mode}
                  className={toolbarSegmentClass(chartMode === mode)}
                >
                  {t(`investmentPerformance.chartMode.${mode}` as Parameters<typeof t>[0])}
                </button>
              ))}
            </div>
          </div>
          {chartMode === 'security' ? (
            <>
              {perfWindowValid && (
                <SecurityComparisonChart
                  securityIds={performanceSecurityIds}
                  indexCodes={activeIndexCodes}
                  startDate={chartStart}
                  endDate={perfWindow.end}
                  subtitle={t('investmentPerformance.chartSubtitle')}
                  reloadKey={reloadKey}
                  exportRef={comparisonExportRef}
                  onExportableChange={setComparisonExportable}
                />
              )}
              {isPerformanceChartCapped && (
                <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                  {t('investmentPerformance.chartLimitedNote', {
                    shown: performanceSecurityIds.length,
                    total: heldSecurityIds.length,
                  })}
                </p>
              )}
            </>
          ) : (
            <>
              <PortfolioReturnChart
                groupBy={chartMode}
                range={perfRequestRange}
                startDate={perfWindow.start}
                periodStartDate={perfWindow.periodStart}
                endDate={perfWindow.end}
                accountIds={periodRequest.accountIds}
                accountIdList={drawnReturnAccountIds}
                accountName={accountNameOf}
                displayCurrency={periodRequest.displayCurrency}
                reloadKey={reloadKey}
                skip={periodRequest.skip}
                exportRef={comparisonExportRef}
                onExportableChange={setComparisonExportable}
                indexCodes={activeIndexCodes}
              />
              {chartMode === 'account' && returnAccountIds.length > drawnReturnAccountIds.length && (
                <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                  {t('investmentPerformance.twrAccountsLimitedNote', {
                    shown: drawnReturnAccountIds.length,
                    total: returnAccountIds.length,
                  })}
                </p>
              )}
            </>
          )}

          {activeIndexCodes.length > 0 && (
            <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
              {t('investmentPerformance.indexOverlayNote')}
            </p>
          )}

          <InvestmentPerformanceHoldingsTable
            rows={holdingRows}
            columns={columns}
            sortField={sortField}
            sortDirection={sortDirection}
            onSort={handleSort}
            accountNameById={accountNameById}
            period={securityPeriod}
          />
        </>
      ) : (
        /* Asset Allocation View */
        <div className={`${CARD_CLASS} px-2 py-4 sm:p-6`}>
          <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-4">
            {t('investmentPerformance.assetAllocation')}
          </h3>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <PieChart>
                  <Pie
                    data={allocationData}
                    cx="50%"
                    cy="50%"
                    innerRadius={60}
                    outerRadius={120}
                    paddingAngle={2}
                    dataKey="value"
                    nameKey="name"
                  >
                    {allocationData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    content={
                      <AllocationTooltip
                        formatCurrencyFull={formatCurrencyFull}
                        formatPlainPercent={formatPlainPercent}
                      />
                    }
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-2">
              {allocationData.map((item, index) => (
                <div
                  key={index}
                  className="flex items-center justify-between p-3 rounded-lg bg-gray-50 dark:bg-gray-700/50"
                >
                  <div className="flex items-center gap-3">
                    <div
                      className="w-4 h-4 rounded"
                      style={{ backgroundColor: item.color }}
                    />
                    <div>
                      <div className="font-medium text-gray-900 dark:text-gray-100">
                        {item.name}
                      </div>
                      {item.symbol && (
                        <div className="text-sm text-gray-500 dark:text-gray-400">
                          {item.symbol}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-medium text-gray-900 dark:text-gray-100">
                      {formatCurrencyFull(item.value)}
                    </div>
                    <div className="text-sm text-gray-500 dark:text-gray-400">
                      {formatPlainPercent(item.percentage, 1)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      </div>
        </>
      )}
    </div>
  );
}
