'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { CARD_CLASS } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { BudgetTrendPartialNote } from '@/components/budgets/PartialTrendFigure';
import { IncludeRealizedGainsToggle } from '@/components/reports/IncludeRealizedGainsToggle';
import { RealizedGapsNote, useRealizedExplanations } from '@/components/reports/IncomeVsExpensesRealized';
import { ReportError } from '@/components/reports/ReportError';
import { ReportToolbar } from '@/components/reports/ReportToolbar';
import { ReportToolbarActions } from '@/components/reports/ReportToolbarActions';
import { RollingForecastTable } from '@/components/reports/RollingForecastTable';
import { TradingChargesNote } from '@/components/reports/TradingChargesNote';
import { useChartDateFormat } from '@/hooks/useChartDateFormat';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useReportData } from '@/hooks/useReportData';
import { useReportRouter } from '@/hooks/useReportRouter';
import { useReportState } from '@/hooks/useReportState';
import { forecastCsvSections, forecastPdfTable, type ForecastLabels } from '@/lib/annual-forecast';
import { annualGroupKeys } from '@/lib/budget-annual-report';
import { trendPartialPairs } from '@/lib/budget-trend-completeness';
import { budgetsApi } from '@/lib/budgets';
import { builtInReportsApi } from '@/lib/built-in-reports';
import { exportCsvSections } from '@/lib/csv-export';
import type { ForecastCell } from '@/types/annual-forecast';

const INCLUDE_REALIZED_STORAGE_KEY = 'monize-reports-annual-forecast-include-realized';
const COMPARE_BUDGET_STORAGE_KEY = 'monize-reports-annual-forecast-compare-budget';
const NO_COMPLETENESS = { missingCurrencies: [], excludedCount: 0 };

/**
 * The Rolling Annual Forecast (issue #3396): where the year is likely to end,
 * from what happened in the months that are over and the budget for the rest.
 * Every figure is the server's; the screen only folds and lays them out.
 */
export function RollingForecastReport() {
  const t = useTranslations('reports');
  const tb = useTranslations('budgets');
  const tc = useTranslations('common');
  const { formatCurrencyCompact } = useNumberFormat();
  const formatDate = useChartDateFormat();
  const router = useReportRouter();
  const today = useFinancialToday();
  const [chosenBudgetId, setChosenBudgetId] = useReportState<string>('annual-forecast.budget', '');
  const [year, setYear] = useReportState('annual-forecast.year', () => Number(today.slice(0, 4)));
  const [collapsedKeys, setCollapsedKeys] = useReportState<readonly string[]>('annual-forecast.collapsed', []);
  const [realizedPref, setRealizedPref] = useLocalStorage<boolean>(INCLUDE_REALIZED_STORAGE_KEY, false);
  const [comparePref, setComparePref] = useLocalStorage<boolean>(COMPARE_BUDGET_STORAGE_KEY, false);
  const includeRealized = realizedPref === true;
  const compare = comparePref === true;
  const collapsed = useMemo(() => new Set(collapsedKeys), [collapsedKeys]);

  const budgetsQuery = useReportData(() => budgetsApi.getAll(), []);
  const budgets = useMemo(() => budgetsQuery.data ?? [], [budgetsQuery.data]);
  // A budget chosen before and deleted since falls back like no choice at all.
  const budget =
    budgets.find((b) => b.id === chosenBudgetId) ?? budgets.find((b) => b.isActive) ?? budgets[0] ?? null;
  const budgetId = budget?.id ?? '';

  const { data, isLoading, error, reload } = useReportData(
    () =>
      budgetId
        ? builtInReportsApi.getAnnualForecast({
            budgetId,
            year,
            ...(includeRealized ? { includeRealizedGains: true } : {}),
          })
        : Promise.resolve(null),
    [budgetId, year, includeRealized],
  );
  // An answer for another budget, year or switch is the previous question's.
  const report =
    data && data.budgetId === budgetId && data.year === year && (data.realized !== null) === includeRealized
      ? data
      : null;

  const labels = useMemo<ForecastLabels>(() => {
    const month = (monthKey: string) => formatDate(`${monthKey}-01`, 'MMM');
    const actualThrough = report?.actualThrough ?? '';
    return {
      category: t('budgetAnnual.colLine'),
      income: t('budgetAnnual.income'),
      expenses: t('budgetAnnual.expenses'),
      totalIncome: t('budgetAnnual.totalIncome'),
      totalExpenses: t('budgetAnnual.totalExpenses'),
      operatingResult: t('incomeVsExpenses.totalOperatingResult'),
      realizedGains: t('incomeVsExpenses.totalRealizedGains'),
      realizedLosses: t('incomeVsExpenses.totalRealizedLosses'),
      tradingCharges: t('annualForecast.tradingCharges'),
      totalForecastResult: t('annualForecast.totalForecastResult'),
      transfers: t('annualForecast.transfers'),
      netTransfers: t('annualForecast.netTransfers'),
      float: tb('lineNames.float'),
      unknown: tb('lineNames.unknown'),
      uncategorized: t('pivot.special.uncategorized'),
      outsideTransferIncome: tb('pages.edit.outsideTransferIncome'),
      transfersFrom: (name) => tb('lineNames.transfersFrom', { name }),
      ownLine: (name) => t('budgetAnnual.ownLine', { name }),
      month: (monthKey) =>
        t('annualForecast.monthColumn', {
          month: month(monthKey),
          kind: t(monthKey <= actualThrough ? 'budgetAnnual.colActual' : 'budgetAnnual.colBudget'),
        }),
      forecast: t('annualForecast.colForecast', { year }),
      annualBudget: t('annualForecast.colAnnualBudget'),
      difference: t('annualForecast.colDifference'),
    };
  }, [t, tb, formatDate, report?.actualThrough, year]);

  const { realized: realizedGap } = useRealizedExplanations(
    report?.realized ?? undefined,
    NO_COMPLETENESS,
    report?.currencyCode ?? '',
  );
  const formatAmount = (amount: number) => formatCurrencyCompact(amount, report?.currencyCode);

  /** What a reader of a file is told that the screen says around the table. */
  const exportNotes = (): string[] => {
    if (!report) return [];
    const pairs = trendPartialPairs([report]);
    return [
      t('annualForecast.hint'),
      ...(report.realized ? [t('annualForecast.realizedHint')] : []),
      ...(report.realized?.tradingCharges ? [t('annualForecast.tradingChargesHint')] : []),
      ...(!report.realized && report.tradingCharges
        ? [tc('tradingCharges.categoryNote', { amount: formatAmount(report.tradingCharges) })]
        : []),
      ...(report.transfers ? [t('annualForecast.transfersHint')] : []),
      ...(pairs === null ? [] : [t('partialData.weightingNoRate', { pairs: pairs.join(', ') })]),
      ...(realizedGap ? [realizedGap] : []),
    ];
  };

  const handleExportCsv = () => {
    if (!report) return;
    exportCsvSections(`annual-forecast-${year}`, forecastCsvSections(report, labels, compare, exportNotes()));
  };

  const handleExportPdf = async () => {
    if (!report || !budget) return;
    const { exportToPdf } = await import('@/lib/pdf-export');
    const formatCell = (cell: ForecastCell) =>
      cell.value === null ? `${formatAmount(cell.known)} ${t('partialData.pdfSuffix')}` : formatAmount(cell.value);
    await exportToPdf({
      title: t('annualForecast.pdfTitle', { year }),
      subtitle: budget.name,
      description: exportNotes().join(' '),
      tableData: forecastPdfTable(report, labels, compare, collapsed, formatCell, formatAmount),
      orientation: 'landscape',
      filename: `annual-forecast-${year}`,
    });
  };

  const toggleRow = (key: string) =>
    setCollapsedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  const groupKeys = report
    ? annualGroupKeys([...report.income.rows, ...report.expenses.rows, ...(report.transfers?.rows ?? [])])
    : [];

  if (budgetsQuery.error) return <ReportError onRetry={budgetsQuery.reload} />;
  if (!budgetsQuery.isLoading && budgets.length === 0) {
    return (
      <div className={CARD_CLASS}>
        <EmptyState title={t('budgetVsActual.noBudgets')} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className={`${CARD_CLASS} p-4`}>
        <ReportToolbar
          account={
            <div className="w-full sm:w-auto">
              <select
                value={budgetId}
                onChange={(e) => setChosenBudgetId(e.target.value)}
                aria-label={t('budgetAnnual.colBudget')}
                className="px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100"
              >
                {budgets.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          }
          dateRange={
            <div className="flex items-center gap-1" role="group" aria-label={t('budgetAnnual.yearLabel')}>
              <Button variant="outline" size="sm" onClick={() => setYear((y) => y - 1)} aria-label={t('budgetAnnual.previousYear')}>
                &lsaquo;
              </Button>
              <span className="min-w-[4rem] text-center text-sm font-medium text-gray-900 dark:text-gray-100">{year}</span>
              <Button variant="outline" size="sm" onClick={() => setYear((y) => y + 1)} aria-label={t('budgetAnnual.nextYear')}>
                &rsaquo;
              </Button>
            </div>
          }
          actions={<ReportToolbarActions onExportPdf={handleExportPdf} onExportCsv={handleExportCsv} disabled={!report} />}
        >
          <IncludeRealizedGainsToggle checked={includeRealized} onChange={setRealizedPref} />
          <div className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <ToggleSwitch checked={compare} onChange={setComparePref} label={t('annualForecast.compareBudget')} size="sm" />
            <span aria-hidden="true">{t('annualForecast.compareBudget')}</span>
          </div>
          {groupKeys.length > 0 && (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setCollapsedKeys([])} disabled={collapsed.size === 0}>
                {t('budgetAnnual.expandAll')}
              </Button>
              <Button variant="outline" size="sm" onClick={() => setCollapsedKeys(groupKeys)}>
                {t('budgetAnnual.collapseAll')}
              </Button>
            </div>
          )}
        </ReportToolbar>
      </div>

      <section className={`${CARD_CLASS} px-2 py-4 sm:p-6`}>
        <p className="mb-3 px-2 text-sm text-gray-600 dark:text-gray-400 sm:px-0">{t('annualForecast.hint')}</p>
        {error ? (
          <ReportError onRetry={reload} />
        ) : isLoading || !report ? (
          <div className="space-y-2">
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        ) : (
          <>
            <RollingForecastTable
              report={report}
              labels={labels}
              compare={compare}
              collapsed={collapsed}
              onToggleRow={toggleRow}
              onOpenTransactions={(href) => router.push(href)}
              formatCurrency={formatAmount}
            />
            <div className="mt-3 space-y-2 px-2 text-sm text-gray-600 dark:text-gray-400 sm:px-0">
              <BudgetTrendPartialNote points={[report]} />
              {report.realized ? (
                <>
                  <RealizedGapsNote realized={report.realized} />
                  <p role="note">{t('annualForecast.realizedHint')}</p>
                  {report.realized.tradingCharges && <p role="note">{t('annualForecast.tradingChargesHint')}</p>}
                </>
              ) : (
                <TradingChargesNote amount={report.tradingCharges} format={formatAmount} />
              )}
              {report.transfers && <p role="note">{t('annualForecast.transfersHint')}</p>}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
