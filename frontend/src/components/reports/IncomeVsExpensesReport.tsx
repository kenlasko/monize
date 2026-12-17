"use client";

import { TradingChargesNote } from "@/components/reports/TradingChargesNote";
import { buildReportRegisterHref } from '@/lib/transactions-href';
import { useMemo, useRef } from "react";
import { useReportState } from "@/hooks/useReportState";
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { useReportRouter } from "@/hooks/useReportRouter";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  ReferenceLine,
} from "recharts";
import { parseISO } from "date-fns";
import { builtInReportsApi } from "@/lib/built-in-reports";
import type { IncomeExpenseCategoryGroupBucket, IncomeExpensePeriodItem } from "@/types/built-in-reports";
import { categoryGroupSearchTerm } from "@/lib/custom-report-links";
import type { Account } from "@/types/account";
import { accountsApi } from "@/lib/accounts";
import { usePersistedAccountFilter } from "@/hooks/usePersistedAccountFilter";
import { transferScopeFor, transferScopeKey } from '@/lib/transfer-scope';
import { ReportAccountMultiSelect } from "@/components/reports/ReportAccountMultiSelect";
import { useNumberFormat } from "@/hooks/useNumberFormat";
import { useReportPeriod } from "@/hooks/useReportPeriod";
import { REPORT_RANGES_TREND } from "@/lib/report-period";
import { useReportData } from "@/hooks/useReportData";
import { useSortableTable, compareValues } from "@/hooks/useSortableTable";
import { DateRangeSelector } from "@/components/ui/DateRangeSelector";
import { ChartViewToggle } from "@/components/ui/ChartViewToggle";
import { ReportToolbarActions } from '@/components/reports/ReportToolbarActions';
import { ChartTooltip } from "@/components/reports/ChartTooltip";
import { ReportError } from "@/components/reports/ReportError";
import { exportToCsv, type CsvValue } from "@/lib/csv-export";
import { chartColors, chartSeriesColor } from "@/lib/chart-colors";
import { useChartDateFormat } from "@/hooks/useChartDateFormat";
import { useTranslations } from 'next-intl';
import { useExchangeRates } from "@/hooks/useExchangeRates";
import { usePartialTotalNote } from "@/hooks/usePartialTotalNote";
import { partialDataNoticeText } from "@/components/reports/PartialDataNotice";
import { isComplete } from "@/lib/currency-total";
import { savingsRateOf, useSavingsRateWithheldText } from "@/components/reports/SavingsRateFigure";
import { useTagKeys } from "@/hooks/useTagKeys";
import { TagKeyBreakdownSelect } from "@/components/reports/TagKeyBreakdownSelect";
import { TagKeyBreakdownBuckets } from "@/components/reports/TagKeyBreakdownBuckets";
import { IncludeTaggedTransfersToggle } from "@/components/reports/IncludeTaggedTransfersToggle";
import { IncludeRealizedGainsToggle } from "@/components/reports/IncludeRealizedGainsToggle";
import {
  IncomeVsExpensesRealizedSummary,
  RealizedGapsNote,
  useRealizedExplanations,
} from "@/components/reports/IncomeVsExpensesRealized";
import {
  IncomeVsExpensesRealizedTable,
  type RealizedRow,
} from "@/components/reports/IncomeVsExpensesRealizedTable";
import { IncomeVsExpensesGroupTable } from "@/components/reports/IncomeVsExpensesGroupTable";
import {
  ReportCategoryGroupSelect,
  ReportCategoryGroupViewSwitch,
} from "@/components/reports/ReportCategoryGroupControls";
import { useReportCategoryGroups } from "@/hooks/useReportCategoryGroups";
import { IncomeVsExpensesSummaryCards } from "@/components/reports/IncomeVsExpensesSummaryCards";
import { TaggedBalanceTooltip, type BalanceTooltipEntry } from "@/components/reports/TaggedBalanceTooltip";
import { periodBalanceFields, taggedBalanceWindow } from "@/lib/tagged-balance";
import { useTaggedFlowBucket } from "@/hooks/useTaggedFlowBucket";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import { flowBarStack } from "@/lib/tagged-flow-stack";
import {
  IncomeVsExpensesTable,
  isFieldVisible,
  type ChartDataItem,
  type IncomeVsExpensesSortField,
} from "@/components/reports/IncomeVsExpensesTable";
import { EmptyState } from '@/components/ui/EmptyState';
import { CHART_GRID_PROPS } from '@/lib/chart-style';
import { CARD_CLASS } from '@/components/ui/Card';

const ACCOUNTS_STORAGE_KEY = 'monize-reports-income-vs-expenses-accounts';
const INCLUDE_TRANSFERS_STORAGE_KEY = 'monize-reports-income-vs-expenses-stack-tagged';
const INCLUDE_REALIZED_STORAGE_KEY = 'monize-reports-income-vs-expenses-include-realized';

// Same account list the dashboard's Income vs Expenses widget offers: an
// investment account's cash legs are excluded from the report by linkage.
// With realized gains included the investment accounts are offered too, since
// their sales are what the realized figures are made of.
const nonInvestmentAccounts = (a: Account) => a.accountType !== 'INVESTMENT';

// The realized series: neither the income green nor the expense red, which
// they sit beside, nor the accent the total result is drawn in.
const REALIZED_GAINS_COLOR = chartSeriesColor(6);
const REALIZED_LOSSES_COLOR = chartSeriesColor(8);

interface IncomeVsExpensesTooltipProps {
  active?: boolean;
  payload?: Array<{
    name: string;
    value: number;
    color: string;
    payload: { fullName: string; SavingsRate: number | null; Savings: number };
  }>;
  label?: string;
  formatCurrency: (value: number) => string;
  formatPercent: (value: number, decimals: number) => string;
  t: ReturnType<typeof useTranslations<'reports'>>;
  /** The Balance view (spec 10.9) reads each bar's tagged flows and Balance. */
  balanceView: boolean;
  /** Why the rate is withheld, when it is. */
  withheldText: string;
  /** Realized gains are included: the operating result takes the rate's line. */
  realizedView?: boolean;
}

function IncomeVsExpensesTooltip({
  active,
  payload,
  formatCurrency,
  formatPercent,
  t,
  balanceView,
  withheldText,
  realizedView = false,
}: IncomeVsExpensesTooltipProps) {
  const data = payload?.[0]?.payload;
  if (balanceView) {
    return (
      <TaggedBalanceTooltip
        active={active}
        payload={payload as unknown as BalanceTooltipEntry[]}
        formatValue={(v) => formatCurrency(v)}
        formatPercent={(p) => formatPercent(p, 2)}
      />
    );
  }
  return (
    <ChartTooltip
      active={active}
      label={data?.fullName}
      payload={payload}
      formatValue={(v) => formatCurrency(v)}
    >
      {data && realizedView && (
        <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
          {t('incomeVsExpenses.operatingResultTooltip', { amount: formatCurrency(data.Savings) })}
        </p>
      )}
      {data && !realizedView && (
        <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
          {data.SavingsRate === null
            ? withheldText
            : t('incomeVsExpenses.savingsRateTooltip', { rate: data.SavingsRate })}
        </p>
      )}
    </ChartTooltip>
  );
}

export function IncomeVsExpensesReport() {
  const t = useTranslations('reports');
  const formatChartDate = useChartDateFormat();
  const router = useReportRouter();
  const chartRef = useRef<HTMLDivElement>(null);
  const { formatCurrencyCompact: formatCurrency, formatCurrencyAxis, formatPercent, formatPercentTrimmed } =
    useNumberFormat();
  const { defaultCurrency } = useExchangeRates();
  const [viewType, setViewType] = useReportState<'bar' | 'table'>('view', 'bar');
  const tagKeys = useTagKeys();
  const groupFilter = useReportCategoryGroups();
  const { groupIds, groupIdsKey, byGroup } = groupFilter;
  const [tagKey, setTagKey] = useReportState('tag-key', '');
  // Which tag-key bucket is selected. Owned here so the main chart can follow
  // the tab; TagKeyBreakdownBuckets is controlled by it.
  const [activeBucketValue, setActiveBucketValue] = useReportState('tag-value', '');
  const {
    dateRange,
    setDateRange,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    resolvedRange,
    isValid,
    periodNav,
  } = useReportPeriod({ defaultRange: "1y", alignment: 'month' });
  const { sortField, sortDirection, handleSort } = useSortableTable<IncomeVsExpensesSortField>(
    'reports.income-vs-expenses.table.sort',
    { field: 'name', direction: 'asc' },
  );

  const { start: rangeStart, end: rangeEnd } = resolvedRange;

  const { data: accountsData, error: accountsError } = useReportData(
    () => accountsApi.getAll(),
    [],
  );
  // Opt-in, off by default and persisted: the window's realized capital gains
  // and losses beside the operating figures (issue #3076).
  const [includeRealizedPref, setIncludeRealizedPref] = useLocalStorage<boolean>(
    INCLUDE_REALIZED_STORAGE_KEY,
    false,
  );
  const includeRealized = includeRealizedPref === true;
  const offeredAccounts = useMemo(
    () =>
      includeRealized
        ? (accountsData ?? [])
        : (accountsData ?? []).filter(nonInvestmentAccounts),
    [accountsData, includeRealized],
  );
  // Persisted so the report opens on the accounts the user last chose; empty
  // means every account, which is the report as it always was. Pruned against
  // every account, so an investment account chosen with realized gains on is
  // still chosen when they are switched back on; while they are off, only the
  // offered accounts are asked for.
  const [storedAccountIds, setSelectedAccountIds] = usePersistedAccountFilter(
    ACCOUNTS_STORAGE_KEY,
    accountsData ?? undefined,
  );
  const selectedAccountIds = useMemo(() => {
    if (includeRealized || accountsData === null) return storedAccountIds;
    const offered = new Set(offeredAccounts.map((a) => a.id));
    return storedAccountIds.filter((id) => offered.has(id));
  }, [includeRealized, accountsData, offeredAccounts, storedAccountIds]);
  const accountIdsKey = selectedAccountIds.join(',');
  // "All Accounts" bounds the tagged flows by every offered account, so it reads
  // them as an explicit every-account selection does (spec 10.8.1). While the
  // offered accounts load, the breakdown is not asked for: the unbounded flows
  // are not a figure to show first.
  const offeredIds = useMemo(
    () =>
      accountsData !== null || accountsError !== null
        ? offeredAccounts.map((a) => a.id)
        : null,
    [accountsData, accountsError, offeredAccounts],
  );
  const transferScope = transferScopeFor(selectedAccountIds, offeredIds);
  const breakdownKey = transferScope.pending ? '' : tagKey;
  // Without a breakdown the boundary changes nothing, so it must not refetch.
  const scopeKey = breakdownKey ? transferScopeKey(transferScope) : '';

  const { data: response, isLoading, error, reload } = useReportData(
    () =>
      isValid
        ? builtInReportsApi.getIncomeVsExpenses({
            startDate: rangeStart || undefined,
            endDate: rangeEnd,
            ...(selectedAccountIds.length > 0 ? { accountIds: selectedAccountIds } : {}),
            ...(breakdownKey ? { tagKey: breakdownKey } : {}),
            ...(breakdownKey && transferScope.accountIds
              ? { transferScopeAccountIds: transferScope.accountIds }
              : {}),
            ...(groupIds.length > 0 ? { categoryGroupIds: groupIds } : {}),
            ...(byGroup ? { groupBy: 'categoryGroup' as const } : {}),
            // The group view is a table of categories, which a sale has none of.
            ...(includeRealized && !byGroup ? { includeRealizedGains: true } : {}),
          })
        : Promise.resolve(null),
    [isValid, rangeStart, rangeEnd, breakdownKey, accountIdsKey, scopeKey, groupIdsKey, byGroup, includeRealized],
  );
  // The realized figures, once the answer carries them.
  const realized = includeRealized && !byGroup ? response?.realized : undefined;
  const realizedView = realized !== undefined;

  // The bucket the breakdown card shows, and so the one whose tagged flows the
  // main chart draws; the untagged bucket has no flows, so it adds no series.
  const { activeBucket, flowBucket, flowsByPeriod } = useTaggedFlowBucket(
    response,
    activeBucketValue,
  );
  const showFlows = flowBucket !== undefined;
  // Opt-in, off by default: a user whose KEY:VALUE tags mean something else
  // would otherwise see the income and expense bars grow unasked, and Savings
  // replaced by a Balance they did not ask for. ON stacks the tagged flows on
  // the bars and shows Balance and Balance % in place of Savings and Savings
  // Rate (spec sections 10.7 and 10.9); income, expenses and net stay the
  // server's values either way (INV-REPORT-003).
  const [includeTransfersPref, setIncludeTransfersPref] = useLocalStorage<boolean>(
    INCLUDE_TRANSFERS_STORAGE_KEY,
    false,
  );
  // Realized gains replace the Savings figure with the total result, so the
  // Balance view, which replaces it with Balance, waits until they are off.
  const balanceView = showFlows && includeTransfersPref === true && !includeRealized;
  const stackFlows = balanceView;
  const withheldText = useSavingsRateWithheldText();
  const rateCompleteness = useMemo(
    () => ({
      missingCurrencies: response?.missingCurrencies ?? [],
      excludedCount: response?.excludedCount ?? 0,
    }),
    [response],
  );
  const ratesWithheld = !isComplete({ value: 0, ...rateCompleteness });

  // Map response to chart data. `name` must be unique across the dataset
  // (used as the XAxis category key); a non-unique value like "May" causes
  // Recharts to resolve the tooltip's payload to the first matching row,
  // showing data from the wrong year on multi-year ranges.
  const chartData = useMemo<ChartDataItem[]>(
    () =>
      (response?.data ?? []).map((item: IncomeExpensePeriodItem) => {
        // Savings is the server's net, its one rounding of the period's
        // exact difference; the difference of the two rounded sides can sit
        // a unit off it (docs/specs/report-rounding-and-aggregation.md
        // rule 4). Every figure stays as it arrives: the table, the tooltip
        // and the CSV read these rows beside the chart.
        const savings = item.net;
        // A period's rate is withheld while the window's valuation is
        // incomplete: the server names the gap for the window, not per period.
        const exactRate = savingsRateOf(item.income, savings, rateCompleteness);
        const savingsRate = exactRate === null ? null : Math.round(exactRate);
        // Flows ride beside the bars and never enter income, expenses or the
        // savings above (INV-REPORT-003). A period the bucket has no row for
        // had no tagged transfer in it, which is a known zero.
        const flows = flowsByPeriod.get(item.period);
        return {
          name: item.period,
          fullName: formatChartDate(parseISO(item.periodStart), "MMM yyyy"),
          Income: item.income,
          Expenses: item.expenses,
          Savings: savings,
          SavingsRate: savingsRate,
          ...(balanceView ? periodBalanceFields(item, flows) : {}),
          ...(realizedView
            ? {
                RealizedGains: item.realizedGains ?? 0,
                RealizedLosses: item.realizedLosses ?? 0,
                TotalResult: item.totalResult ?? savings,
              }
            : {}),
          ...(flowBucket
            ? {
                TaggedInflows: flows ? flows.taggedInflows : 0,
                TaggedOutflows: flows ? flows.taggedOutflows : 0,
              }
            : {}),
          // The dates the bar covers come from the server, which decided the
          // bucket; deriving them again here is a second definition of it.
          monthStart: item.periodStart,
          monthEnd: item.periodEnd,
        };
      }),
    [response, formatChartDate, flowBucket, flowsByPeriod, balanceView, rateCompleteness, realizedView],
  );

  /**
   * The window's figures, and whether they are the whole story.
   *
   * The server withholds each total when a row could not be converted and sends
   * the part that did convert beside it, so what is shown is the subtotal and
   * the marker says so. Sharing one `ConvertedTotal` across all four keeps them
   * from disagreeing about their own completeness. Savings is the server's net
   * of the known sides, not the difference of their two readings.
   */
  const totals = useMemo(() => {
    const totalIncome = response?.totals.knownIncome ?? 0;
    const totalExpenses = response?.totals.knownExpenses ?? 0;
    const totalSavings = response?.totals.knownNet ?? 0;
    // Withheld, not computed over the known parts, while a component is left out.
    const savingsRate = savingsRateOf(totalIncome, totalSavings, rateCompleteness);
    return { totalIncome, totalExpenses, totalSavings, savingsRate };
  }, [response, rateCompleteness]);

  const completeness = rateCompleteness;
  // The window's Balance: a total only when the All totals are known and the
  // active bucket is complete; otherwise a subtotal that says so.
  const balanceWindow = useMemo(
    () =>
      balanceView && flowBucket && response
        ? taggedBalanceWindow(
            {
              income: totals.totalIncome,
              expenses: totals.totalExpenses,
              taggedInflows: flowBucket.taggedInflows,
              taggedOutflows: flowBucket.taggedOutflows,
            },
            response.totals.income !== null && response.totals.expenses !== null,
            completeness,
            flowBucket,
          )
        : undefined,
    [balanceView, flowBucket, response, totals, completeness],
  );
  const reportingCurrency = response?.currency ?? defaultCurrency;
  const realizedExplanations = useRealizedExplanations(realized, completeness, reportingCurrency);
  // The screen marks income, expenses and savings with `PartialTotal`; the PDF
  // writes the same three under a note, since a document has no hover.
  const { noteFor } = usePartialTotalNote();

  // A stored sort on a flow column falls back to the month when that column is
  // not on the screen.
  const columnMode = {
    showFlows,
    balanceView,
    showOutflows: balanceView && flowBucket !== undefined && flowBucket.taggedOutflows !== 0,
  };
  const effectiveSortField = isFieldVisible(sortField, columnMode) ? sortField : 'name';

  const sortedTableData = useMemo(() => {
    const sorted = [...chartData];
    sorted.sort((a, b) => {
      let comparison = 0;
      switch (effectiveSortField) {
        case 'name':
          comparison = compareValues(a.name, b.name);
          break;
        case 'income':
          comparison = compareValues(a.Income, b.Income);
          break;
        case 'expenses':
          comparison = compareValues(a.Expenses, b.Expenses);
          break;
        case 'savings':
          comparison = compareValues(a.Savings, b.Savings);
          break;
        case 'savingsRate':
          comparison = compareValues(a.SavingsRate, b.SavingsRate);
          break;
        case 'balance':
          comparison = compareValues(a.Balance, b.Balance);
          break;
        case 'balancePercent':
          comparison = compareValues(a.BalancePercent, b.BalancePercent);
          break;
        case 'taggedInflows':
          comparison = compareValues(a.TaggedInflows, b.TaggedInflows);
          break;
        case 'taggedOutflows':
          comparison = compareValues(a.TaggedOutflows, b.TaggedOutflows);
          break;
      }
      return sortDirection === 'asc' ? comparison : -comparison;
    });
    return sorted;
  }, [chartData, effectiveSortField, sortDirection]);


  // The row's primary action, named once so the pointer and the keyboard cannot
  // come to run two slightly different pushes.
  const openMonth = (row: ChartDataItem) =>
    router.push(buildReportRegisterHref(selectedAccountIds, { startDate: row.monthStart, endDate: row.monthEnd }));
  // A group row opens the report's accounts and whole window, searched to the
  // group by name (`group:="Name"`, No group `-group:*`), the term a custom
  // report's group row uses; none where the search cannot say it exactly.
  const groupDrillHref = (group: IncomeExpenseCategoryGroupBucket): string | null => {
    const term = categoryGroupSearchTerm(group.categoryGroupId ?? 'none', group.categoryGroupName ?? undefined);
    return term
      ? buildReportRegisterHref(selectedAccountIds, { search: term, startDate: rangeStart || undefined, endDate: rangeEnd })
      : null;
  };

  const handleExportPdf = async () => {
    const { exportToPdf } = await import("@/lib/pdf-export");
    const partialNote = noteFor({ value: totals.totalIncome, ...completeness });
    const realizedNote = realized && realized.unknownCount > 0 ? '*' : '';
    const totalNote = realizedNote || (partialNote ? '*' : '');
    await exportToPdf({
      title: t('page.names.income-vs-expenses' as Parameters<typeof t>[0]),
      summaryCards: realized
        ? [
            { label: t('incomeVsExpenses.totalIncome'), value: formatCurrency(totals.totalIncome), color: "#16a34a", note: partialNote },
            { label: t('incomeVsExpenses.totalExpenses'), value: formatCurrency(totals.totalExpenses), color: "#dc2626", note: partialNote },
            { label: t('incomeVsExpenses.totalOperatingResult'), value: formatCurrency(totals.totalSavings), color: totals.totalSavings >= 0 ? "#2563eb" : "#ea580c", note: partialNote },
            { label: t('incomeVsExpenses.totalRealizedGains'), value: `${formatCurrency(realized.knownGains)}${realizedNote}`, color: "#16a34a" },
            { label: t('incomeVsExpenses.totalRealizedLosses'), value: `${formatCurrency(realized.knownLosses)}${realizedNote}`, color: "#dc2626" },
            { label: t('incomeVsExpenses.totalRealizedResult'), value: `${formatCurrency(realized.knownTotalResult)}${totalNote}`, color: realized.knownTotalResult >= 0 ? "#9333ea" : "#ea580c" },
          ]
        : balanceWindow && flowBucket
        ? [
            { label: t('incomeVsExpenses.totalIncome'), value: formatCurrency(totals.totalIncome), color: "#16a34a", note: partialNote },
            { label: t('tagBreakdown.inflows'), value: formatCurrency(flowBucket.taggedInflows), color: "#4f46e5" },
            { label: t('incomeVsExpenses.totalExpenses'), value: formatCurrency(totals.totalExpenses), color: "#dc2626", note: partialNote },
            ...(flowBucket.taggedOutflows !== 0
              ? [{ label: t('tagBreakdown.outflows'), value: formatCurrency(flowBucket.taggedOutflows), color: "#4f46e5" }]
              : []),
            { label: t('tagBreakdown.balance'), value: `${formatCurrency(balanceWindow.balance ?? 0)}${balanceWindow.complete ? "" : "*"}`, color: (balanceWindow.balance ?? 0) >= 0 ? "#2563eb" : "#ea580c" },
            { label: t('tagBreakdown.balancePercent'), value: balanceWindow.balancePercent === null ? "\u2014" : formatPercent(balanceWindow.balancePercent, 2), color: (balanceWindow.balancePercent ?? 0) >= 0 ? "#9333ea" : "#ea580c" },
          ]
        : [
            { label: t('incomeVsExpenses.totalIncome'), value: formatCurrency(totals.totalIncome), color: "#16a34a", note: partialNote },
            { label: t('incomeVsExpenses.totalExpenses'), value: formatCurrency(totals.totalExpenses), color: "#dc2626", note: partialNote },
            { label: t('incomeVsExpenses.totalSavings'), value: formatCurrency(totals.totalSavings), color: totals.totalSavings >= 0 ? "#2563eb" : "#ea580c", note: partialNote },
            totals.savingsRate === null
              ? { label: t('incomeVsExpenses.savingsRate'), value: "\u2014", color: "#9333ea", note: withheldText(completeness) }
              : { label: t('incomeVsExpenses.savingsRate'), value: formatPercent(totals.savingsRate, 1), color: totals.savingsRate >= 0 ? "#9333ea" : "#ea580c" },
          ],
      chartContainer: chartRef.current,
      filename: "income-vs-expenses",
    });
  };

  const handleExportCsv = () => {
    // The totals are subtotals when a row was left out; the file says so, as the screen does.
    const note = partialDataNoticeText(t, { ...completeness, displayCurrency: reportingCurrency });
    const withNote = (rows: CsvValue[][]) => (note ? [...rows, [], [note]] : rows);
    if (byGroup) {
      const rows = (response?.categoryGroups ?? []).map((g) => [
        g.categoryGroupName ?? t('categoryGroupReport.noGroup'),
        g.totals.knownIncome,
        g.totals.knownExpenses,
        g.totals.knownNet,
      ]);
      exportToCsv(
        'income-vs-expenses-by-group',
        [t('categoryGroupReport.csvColGroup'), t('incomeVsExpenses.colIncome'), t('incomeVsExpenses.colExpenses'), t('categoryGroupReport.colNet')],
        withNote(rows),
      );
      return;
    }
    if (realized) {
      const headers = [
        t('incomeVsExpenses.colMonth'),
        t('incomeVsExpenses.colIncome'),
        t('incomeVsExpenses.colExpenses'),
        t('incomeVsExpenses.colOperatingResult'),
        t('incomeVsExpenses.colRealizedGains'),
        t('incomeVsExpenses.colRealizedLosses'),
        t('incomeVsExpenses.colTotalResult'),
      ];
      const rows: CsvValue[][] = chartData.map((d) => [
        d.fullName,
        d.Income,
        d.Expenses,
        d.Savings,
        d.RealizedGains ?? null,
        d.RealizedLosses ?? null,
        d.TotalResult ?? null,
      ]);
      // The realized gaps, in words, after the operating ones.
      const realizedGap = realizedExplanations.realized;
      const withGaps = realizedGap ? [...withNote(rows), [], [realizedGap]] : withNote(rows);
      exportToCsv('income-vs-expenses', headers, withGaps);
      return;
    }
    if (balanceView) {
      // Same columns, same order as the table: Income, Tagged inflows,
      // Expenses, Tagged outflows (only when there are some), Balance, Balance %.
      const withOutflows = columnMode.showOutflows;
      const headers = [
        t('incomeVsExpenses.colMonth'),
        t('incomeVsExpenses.colIncome'),
        t('tagBreakdown.inflows'),
        t('incomeVsExpenses.colExpenses'),
        ...(withOutflows ? [t('tagBreakdown.outflows')] : []),
        t('tagBreakdown.balance'),
        t('tagBreakdown.balancePercent'),
      ];
      const rows = sortedTableData.map((d) => [
        d.fullName,
        d.Income,
        d.TaggedInflows ?? null,
        d.Expenses,
        ...(withOutflows ? [d.TaggedOutflows ?? null] : []),
        d.Balance ?? null,
        d.BalancePercent == null ? null : formatPercentTrimmed(d.BalancePercent),
      ]);
      exportToCsv('income-vs-expenses', headers, withNote(rows));
      return;
    }
    const headers = [t('incomeVsExpenses.colMonth'), t('incomeVsExpenses.colIncome'), t('incomeVsExpenses.colExpenses'), t('incomeVsExpenses.colSavings'), t('incomeVsExpenses.colSavingsRate'), ...(showFlows ? [t('tagBreakdown.inflows'), t('tagBreakdown.outflows')] : []), ...(ratesWithheld ? [t('incomeVsExpenses.colNote')] : [])];
    // The reason is one fact about the export: it goes on the first row only.
    const rows = sortedTableData.map((d, i) => [
      d.fullName,
      d.Income,
      d.Expenses,
      d.Savings,
      d.SavingsRate === null ? null : formatPercentTrimmed(d.SavingsRate),
      ...(showFlows ? [d.TaggedInflows ?? null, d.TaggedOutflows ?? null] : []),
      ...(ratesWithheld ? [i === 0 ? withheldText(completeness) : null] : []),
    ]);
    exportToCsv('income-vs-expenses', headers, withNote(rows));
  };

  const barClickedRef = useRef(false);

  const handleBarClick = (reportSide: 'income' | 'expense') => (data: { payload?: { monthStart?: string; monthEnd?: string } }) => {
    barClickedRef.current = true;
    const monthStart = data.payload?.monthStart;
    const monthEnd = data.payload?.monthEnd;
    if (!monthStart || !monthEnd) return;
    // The API labels a partial month with its full calendar boundaries.
    const from = rangeStart > monthStart ? rangeStart : monthStart;
    const to = rangeEnd && rangeEnd < monthEnd ? rangeEnd : monthEnd;
    if (from <= to) {
      router.push(buildReportRegisterHref(selectedAccountIds, {
        reportSide, startDate: from, endDate: to,
      }));
    }
  };

  const handleChartClick = (state: any) => {
    if (barClickedRef.current) {
      barClickedRef.current = false;
      return;
    }
    const label = state?.activeLabel;
    if (!label) return;
    const item = chartData.find((d) => d.name === label);
    if (item?.monthStart && item?.monthEnd) {
      openMonth(item);
    }
  };

  return (
    <div className="space-y-6">
      {/* Controls -- always rendered so focus inside DateInput survives reloads */}
      <div className={`${CARD_CLASS} p-4`}>
        <div className="flex flex-wrap gap-4 items-center justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <ReportAccountMultiSelect
              accounts={offeredAccounts}
              value={selectedAccountIds}
              onChange={setSelectedAccountIds}
              filter={includeRealized ? undefined : nonInvestmentAccounts}
            />
            <ReportCategoryGroupSelect state={groupFilter} />
          </div>
          <DateRangeSelector
            ranges={REPORT_RANGES_TREND}
            value={dateRange}
            onChange={setDateRange}
            periodNav={periodNav}
            showCustom
            customStartDate={startDate}
            onCustomStartDateChange={setStartDate}
            customEndDate={endDate}
            onCustomEndDateChange={setEndDate}
          />
          <div className="flex flex-wrap items-center gap-4">
            <ReportCategoryGroupViewSwitch state={groupFilter} />
            {/* The group view is a table only; the toggle keeps its space
                (hidden, out of the tab order) so the toolbar does not reflow
                when the grouping changes. */}
            <ChartViewToggle
              value={viewType}
              onChange={(v) => setViewType(v as 'bar' | 'table')}
              options={['bar', 'table']}
              className={byGroup ? 'invisible' : undefined}
            />
            <TagKeyBreakdownSelect tagKeys={tagKeys} value={tagKey} onChange={setTagKey} />
            {showFlows && !includeRealized && (
              <IncludeTaggedTransfersToggle checked={balanceView} onChange={setIncludeTransfersPref} />
            )}
          </div>
          <ReportToolbarActions
            onExportPdf={handleExportPdf}
            onExportCsv={handleExportCsv}
            disabled={isLoading || !!error || chartData.length === 0}
          />
        </div>
        {/* Its own row, flush left: it changes what the whole report adds up. */}
        <div className="mt-4 flex justify-start">
          <IncludeRealizedGainsToggle checked={includeRealized} onChange={setIncludeRealizedPref} />
        </div>
      </div>

      {/* Chart */}
      <div ref={chartRef} className={`${CARD_CLASS} px-2 py-4 sm:p-6`}>
        {isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-8 w-1/3" />
            <Skeleton className="h-96 w-full" />
          </div>
        ) : error ? (
          <ReportError onRetry={reload} />
        ) : chartData.length === 0 ? (
          <EmptyState title={t('incomeVsExpenses.noData')} />
        ) : byGroup ? (
          <IncomeVsExpensesGroupTable
            groups={response?.categoryGroups ?? []}
            totals={response!.totals}
            completeness={completeness}
            reportingCurrency={reportingCurrency}
            drillHref={groupDrillHref}
            onDrill={(href) => router.push(href)}
          />
        ) : viewType === 'table' && realized ? (
          <>
            <IncomeVsExpensesRealizedTable
              rows={chartData as RealizedRow[]}
              totals={totals}
              realized={realized}
              completeness={completeness}
              reportingCurrency={reportingCurrency}
              onOpenMonth={openMonth}
            />
            <RealizedGapsNote realized={realized} className="mt-4" />
          </>
        ) : viewType === 'table' ? (
          <IncomeVsExpensesTable
            rows={sortedTableData}
            sortField={sortField}
            sortDirection={sortDirection}
            onSort={handleSort}
            totals={totals}
            completeness={completeness}
            reportingCurrency={reportingCurrency}
            flowBucket={flowBucket}
            balanceWindow={balanceWindow}
            onOpenMonth={openMonth}
          />
        ) : (
          <>
            <div className="h-96">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart
                  data={chartData}
                  margin={{ top: 20, right: 10, left: 0, bottom: 5 }}
                  onClick={handleChartClick}
                  style={{ cursor: "pointer" }}
                >
                  <CartesianGrid {...CHART_GRID_PROPS} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 12 }}
                    tickFormatter={(value: string) =>
                      formatChartDate(`${value}-01`, "MMM")
                    }
                  />
                  <YAxis
                    tickFormatter={formatCurrencyAxis}
                    tick={{ fontSize: 12 }}
                  />
                  <Tooltip content={<IncomeVsExpensesTooltip formatCurrency={formatCurrency} formatPercent={formatPercent} t={t} balanceView={balanceView} withheldText={withheldText(completeness)} realizedView={realizedView} />} />
                  <Legend />
                  <ReferenceLine y={0} stroke={chartColors.axis} />
                  <Bar
                    dataKey="Income"
                    name={t('incomeVsExpenses.seriesIncome')}
                    fill={chartColors.income}
                    {...flowBarStack(stackFlows, 'income', 'base')}
                    cursor="pointer"
                    onClick={handleBarClick('income')}
                  />
                  <Bar
                    dataKey="Expenses"
                    name={t('incomeVsExpenses.seriesExpenses')}
                    fill={chartColors.expense}
                    {...flowBarStack(stackFlows, 'expenses', 'base')}
                    cursor="pointer"
                    onClick={handleBarClick('expense')}
                  />
                  {realizedView && (
                    <Bar
                      dataKey="RealizedGains"
                      name={t('incomeVsExpenses.seriesRealizedGains')}
                      fill={REALIZED_GAINS_COLOR}
                      cursor="pointer"
                    />
                  )}
                  {realizedView && (
                    <Bar
                      dataKey="RealizedLosses"
                      name={t('incomeVsExpenses.seriesRealizedLosses')}
                      fill={REALIZED_LOSSES_COLOR}
                      cursor="pointer"
                    />
                  )}
                  <Bar
                    dataKey={realizedView ? "TotalResult" : balanceView ? "Balance" : "Savings"}
                    name={
                      realizedView
                        ? t('incomeVsExpenses.seriesTotalResult')
                        : balanceView
                          ? t('tagBreakdown.balance')
                          : t('incomeVsExpenses.seriesSavings')
                    }
                    fill={chartColors.primary}
                    radius={[4, 4, 0, 0]}
                    cursor="pointer"
                  />
                  {/* The funding series: the active tag bucket's transfer flows,
                      drawn in the indigo pair the breakdown card uses so they
                      never read as income or expenses. Absent without a tag
                      key or on the untagged tab. */}
                  {flowBucket && (
                    <Bar
                      dataKey="TaggedInflows"
                      name={t('tagBreakdown.inflowsSeries', { value: flowBucket.value })}
                      fill={chartColors.inflow}
                      {...flowBarStack(stackFlows, 'income', 'tagged')}
                    />
                  )}
                  {flowBucket && (
                    <Bar
                      dataKey="TaggedOutflows"
                      name={t('tagBreakdown.outflowsSeries', { value: flowBucket.value })}
                      fill={chartColors.outflow}
                      {...flowBarStack(stackFlows, 'expenses', 'tagged')}
                    />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>

            {realized ? (
              <>
                <IncomeVsExpensesRealizedSummary
                  totals={totals}
                  realized={realized}
                  completeness={completeness}
                  reportingCurrency={reportingCurrency}
                />
                <RealizedGapsNote realized={realized} className="mt-4" />
              </>
            ) : (
              <IncomeVsExpensesSummaryCards
                totals={totals}
                completeness={completeness}
                reportingCurrency={reportingCurrency}
                balance={balanceWindow && flowBucket ? { bucket: flowBucket, window: balanceWindow } : undefined}
              />
            )}
            {/* A categorized fee or tax on a trade is in the expenses and also
                inside a cost basis or a realized gain (INV-CHARGE-006). */}
            <TradingChargesNote
              amount={response?.tradingCharges}
              currency={reportingCurrency}
              className="mt-4"
            />
          </>
        )}
      </div>

      {!isLoading && !error && response?.tagKey && response.buckets && (
        <TagKeyBreakdownBuckets
          tagKey={response.tagKey}
          buckets={response.buckets}
          reportingCurrency={reportingCurrency}
          idPrefix="income-vs-expenses-tag"
          activeValue={activeBucket?.value}
          onActiveValueChange={setActiveBucketValue}
        />
      )}
    </div>
  );
}
