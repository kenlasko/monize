import type { useTranslations } from 'next-intl';
import type { CsvValue } from '@/lib/csv-export';
import type { PdfSummaryCard } from '@/lib/pdf-export-cards';
import type { IncomeExpenseRealizedTotals } from '@/types/built-in-reports';
import type { ChartDataItem } from '@/components/reports/IncomeVsExpensesTable';

type ReportsT = ReturnType<typeof useTranslations<'reports'>>;

/**
 * Income vs Expenses' CSV with realized gains included (issue #3076): the
 * table's columns in the table's order, each figure as the server sent it.
 */
export function realizedCsv(
  t: ReportsT,
  rows: readonly ChartDataItem[],
): { headers: string[]; rows: CsvValue[][] } {
  return {
    headers: [
      t('incomeVsExpenses.colMonth'),
      t('incomeVsExpenses.colIncome'),
      t('incomeVsExpenses.colExpenses'),
      t('incomeVsExpenses.colOperatingResult'),
      t('incomeVsExpenses.colRealizedGains'),
      t('incomeVsExpenses.colRealizedLosses'),
      t('incomeVsExpenses.colTotalResult'),
    ],
    rows: rows.map((d) => [
      d.fullName,
      d.Income,
      d.Expenses,
      d.Savings,
      d.RealizedGains ?? null,
      d.RealizedLosses ?? null,
      d.TotalResult ?? null,
    ]),
  };
}

/**
 * The PDF's summary cards with realized gains included, in the screen's
 * order. A partial figure carries its reason as the card's note, as the
 * operating cards do, since a document has no hover.
 */
export function realizedPdfCards(
  t: ReportsT,
  formatCurrency: (value: number) => string,
  totals: { totalIncome: number; totalExpenses: number; totalSavings: number },
  realized: IncomeExpenseRealizedTotals,
  notes: { operating?: string; realized?: string; total?: string },
): PdfSummaryCard[] {
  const signed = (value: number, positive: string) => (value >= 0 ? positive : '#ea580c');
  return [
    { label: t('incomeVsExpenses.totalIncome'), value: formatCurrency(totals.totalIncome), color: '#16a34a', note: notes.operating },
    { label: t('incomeVsExpenses.totalExpenses'), value: formatCurrency(totals.totalExpenses), color: '#dc2626', note: notes.operating },
    { label: t('incomeVsExpenses.totalOperatingResult'), value: formatCurrency(totals.totalSavings), color: signed(totals.totalSavings, '#2563eb'), note: notes.operating },
    { label: t('incomeVsExpenses.totalRealizedGains'), value: formatCurrency(realized.knownGains), color: '#16a34a', note: notes.realized },
    { label: t('incomeVsExpenses.totalRealizedLosses'), value: formatCurrency(realized.knownLosses), color: '#dc2626', note: notes.realized },
    { label: t('incomeVsExpenses.totalRealizedResult'), value: formatCurrency(realized.knownTotalResult), color: signed(realized.knownTotalResult, '#9333ea'), note: notes.total },
  ];
}
