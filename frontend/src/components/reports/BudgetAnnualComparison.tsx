'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { CARD_CLASS } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/LoadingSkeleton';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { ReportToolbarActions } from '@/components/reports/ReportToolbarActions';
import { ReportToolbar } from '@/components/reports/ReportToolbar';
import { ReportError } from '@/components/reports/ReportError';
import { BudgetTrendPartialNote } from '@/components/budgets/PartialTrendFigure';
import { BudgetAnnualComparisonTable } from '@/components/reports/BudgetAnnualComparisonTable';
import { useReportData } from '@/hooks/useReportData';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useChartDateFormat } from '@/hooks/useChartDateFormat';
import { budgetsApi } from '@/lib/budgets';
import { exportCsvSections } from '@/lib/csv-export';
import { trendPartialPairs } from '@/lib/budget-trend-completeness';
import {
  annualCsvSections,
  annualGroupKeys,
  annualPdfTables,
  type AnnualExportLabels,
  type AnnualRowLabels,
} from '@/lib/budget-annual-report';

interface BudgetAnnualComparisonProps {
  budgetId: string;
  budgetName: string;
}

/**
 * The annual Budget vs Actual below the By Category view of the Budget vs
 * Actual report (issue #3096): a year of the budget's plan beside its actuals,
 * month by month, with the year to date on request, CSV and PDF exports, and
 * each actual leading to the transactions behind it.
 */
export function BudgetAnnualComparison({ budgetId, budgetName }: BudgetAnnualComparisonProps) {
  const t = useTranslations('reports');
  const tb = useTranslations('budgets');
  const { formatCurrencyCompact } = useNumberFormat();
  const formatDate = useChartDateFormat();
  const today = useFinancialToday();
  const [year, setYear] = useState(() => Number(today.slice(0, 4)));
  const [showYtd, setShowYtd] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  const { data, isLoading, error, reload } = useReportData(
    () => budgetsApi.getAnnualReport(budgetId, year),
    [budgetId, year],
  );
  // A report for another budget or year is the previous question's answer.
  const report = data && data.budgetId === budgetId && data.year === year ? data : null;

  const rowLabels = useMemo<AnnualRowLabels>(
    () => ({
      float: tb('lineNames.float'),
      unknown: tb('lineNames.unknown'),
      transfersFrom: (name) => tb('lineNames.transfersFrom', { name }),
      outsideTransferIncome: tb('pages.edit.outsideTransferIncome'),
      ownLine: (name) => t('budgetAnnual.ownLine', { name }),
    }),
    [t, tb],
  );

  const formatAmount = (amount: number) => formatCurrencyCompact(amount, report?.currencyCode);
  const partialPairs = report
    ? trendPartialPairs([{ valuationComplete: report.valuationComplete, missingRatePairs: report.missingRatePairs }])
    : null;
  const partialNote =
    partialPairs === null ? null : t('partialData.weightingNoRate', { pairs: partialPairs.join(', ') });

  const exportLabels = (): AnnualExportLabels => ({
    rowLabels,
    income: t('budgetAnnual.income'),
    expenses: t('budgetAnnual.expenses'),
    totalIncome: t('budgetAnnual.totalIncome'),
    totalExpenses: t('budgetAnnual.totalExpenses'),
    netCashFlow: t('budgetAnnual.netCashFlow'),
    line: t('budgetAnnual.colLine'),
    year: t('budgetAnnual.colYear'),
    ytd: t('budgetAnnual.colYtd'),
    budgeted: t('budgetAnnual.colBudget'),
    actual: t('budgetAnnual.colActual'),
    variance: t('budgetAnnual.colVariance'),
    month: (monthKey) => formatDate(`${monthKey}-01`, 'MMM'),
    partialNote,
  });

  // The exports hold the year to date only while the screen shows it.
  const exportedReport = () =>
    report && !showYtd ? { ...report, ytdThrough: null } : report;

  const handleExportCsv = () => {
    const shown = exportedReport();
    if (!shown) return;
    exportCsvSections(`budget-annual-${year}`, annualCsvSections(shown, exportLabels()));
  };

  const handleExportPdf = async () => {
    const shown = exportedReport();
    if (!shown) return;
    const { exportToPdf } = await import('@/lib/pdf-export');
    const tables = annualPdfTables(
      shown,
      exportLabels(),
      formatAmount,
      (known) => `${formatAmount(known)} ${t('partialData.pdfSuffix')}`,
    );
    await exportToPdf({
      title: t('budgetAnnual.pdfTitle', { year }),
      subtitle: budgetName,
      description: partialNote ?? undefined,
      additionalTables: tables,
      orientation: 'landscape',
      filename: `budget-annual-${year}`,
    });
  };

  const groupKeys = report ? annualGroupKeys([...report.income.rows, ...report.expense.rows]) : [];

  const toggleRow = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <section className={`${CARD_CLASS} px-2 py-4 sm:p-6`} aria-labelledby="budget-annual-heading">
      <h3
        id="budget-annual-heading"
        className="mb-3 px-2 text-base font-semibold text-gray-900 dark:text-gray-100 sm:px-0"
      >
        {t('budgetAnnual.title')}
      </h3>
      <ReportToolbar
        className="mb-4 px-2 sm:px-0"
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
        {report?.ytdThrough != null && (
          <div className="flex items-center gap-2">
            <ToggleSwitch checked={showYtd} onChange={setShowYtd} label={t('budgetAnnual.showYtd')} size="sm" />
            <span className="text-sm text-gray-700 dark:text-gray-300" aria-hidden="true">
              {t('budgetAnnual.showYtd')}
            </span>
          </div>
        )}
        {groupKeys.length > 0 && (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setCollapsed(new Set())} disabled={collapsed.size === 0}>
              {t('budgetAnnual.expandAll')}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setCollapsed(new Set(groupKeys))}>
              {t('budgetAnnual.collapseAll')}
            </Button>
          </div>
        )}
      </ReportToolbar>
      <p className="mb-3 px-2 text-xs text-gray-500 dark:text-gray-400 sm:px-0">{t('budgetAnnual.hint')}</p>
      {error ? (
        <ReportError onRetry={reload} />
      ) : isLoading || !report ? (
        <div className="space-y-2">
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : (
        <>
          <BudgetAnnualComparisonTable
            report={report}
            showYtd={showYtd}
            collapsed={collapsed}
            onToggleRow={toggleRow}
            rowLabels={rowLabels}
            formatCurrency={formatAmount}
          />
          <BudgetTrendPartialNote
            points={[{ valuationComplete: report.valuationComplete, missingRatePairs: report.missingRatePairs }]}
          />
        </>
      )}
    </section>
  );
}
