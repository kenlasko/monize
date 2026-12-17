'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { CAPTION_CLASS, CellLabel, PHONE_HEADER_CLASS, TABLE_BODY_CLASS, TABLE_CLASS } from '@/components/ui/Table';
import type {
  SortColumn as TableSortColumn,
  SortColumnsByField as TableSortColumnsByField,
} from '@/components/ui/Table';
import { INTERACTIVE_ROW_FOCUS_CLASS, activateOnKey } from '@/components/ui/interactive-row';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { SortableHeader } from '@/components/ui/SortableHeader';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useSortableTable, compareValues } from '@/hooks/useSortableTable';
import type { IncomeExpenseRealizedTotals } from '@/types/built-in-reports';
import {
  realizedCompleteness,
  totalResultCompleteness,
  useRealizedExplanations,
} from '@/components/reports/IncomeVsExpensesRealized';
import type { ChartDataItem } from '@/components/reports/IncomeVsExpensesTable';

export type RealizedSortField =
  | 'name'
  | 'income'
  | 'expenses'
  | 'operatingResult'
  | 'realizedGains'
  | 'realizedLosses'
  | 'totalResult';

type SortColumn = TableSortColumn<RealizedSortField, 'right'>;

/** The row the realized table reads: a chart row with its realized figures. */
export type RealizedRow = ChartDataItem & {
  RealizedGains: number;
  RealizedLosses: number;
  TotalResult: number;
};

const HEADER_CLASS = 'px-4 py-3 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase';
const MONEY_CELL = 'p-0 text-right text-xs whitespace-nowrap sm:table-cell sm:px-4 sm:py-3 sm:text-sm';
const signed = (value: number) =>
  value >= 0 ? 'text-blue-600 dark:text-blue-400' : 'text-orange-600 dark:text-orange-400';

const VALUE_OF: Record<Exclude<RealizedSortField, 'name'>, (row: RealizedRow) => number> = {
  income: (row) => row.Income,
  expenses: (row) => row.Expenses,
  operatingResult: (row) => row.Savings,
  realizedGains: (row) => row.RealizedGains,
  realizedLosses: (row) => row.RealizedLosses,
  totalResult: (row) => row.TotalResult,
};

interface IncomeVsExpensesRealizedTableProps {
  rows: RealizedRow[];
  totals: { totalIncome: number; totalExpenses: number; totalSavings: number };
  realized: IncomeExpenseRealizedTotals;
  completeness: { missingCurrencies: string[]; excludedCount: number };
  reportingCurrency: string;
  onOpenMonth: (row: ChartDataItem) => void;
}

/**
 * Income vs Expenses as a table with realized gains included (issue #3076):
 * each period's income, expenses, operating result, realized gains, realized
 * losses and total result, and the window's totals beneath. Below `sm` each
 * row wraps into a three-column grid, as the default table does.
 */
export function IncomeVsExpensesRealizedTable({
  rows,
  totals,
  realized,
  completeness,
  reportingCurrency,
  onOpenMonth,
}: IncomeVsExpensesRealizedTableProps) {
  const t = useTranslations('reports');
  const { formatCurrencyCompact: formatCurrency } = useNumberFormat();
  const explanations = useRealizedExplanations(realized, completeness, reportingCurrency);
  const { sortField, sortDirection, handleSort } = useSortableTable<RealizedSortField>(
    'reports.income-vs-expenses.realized.sort',
    { field: 'name', direction: 'asc' },
  );

  const columns: TableSortColumnsByField<RealizedSortField, SortColumn> = {
    name: { field: 'name', label: t('incomeVsExpenses.colMonth') },
    income: { field: 'income', label: t('incomeVsExpenses.colIncome'), align: 'right' },
    expenses: { field: 'expenses', label: t('incomeVsExpenses.colExpenses'), align: 'right' },
    operatingResult: { field: 'operatingResult', label: t('incomeVsExpenses.colOperatingResult'), align: 'right' },
    realizedGains: { field: 'realizedGains', label: t('incomeVsExpenses.colRealizedGains'), align: 'right' },
    realizedLosses: { field: 'realizedLosses', label: t('incomeVsExpenses.colRealizedLosses'), align: 'right' },
    totalResult: { field: 'totalResult', label: t('incomeVsExpenses.colTotalResult'), align: 'right' },
  };
  const sortColumns = Object.values(columns);

  const sorted = useMemo(() => {
    const out = [...rows];
    out.sort((a, b) => {
      const comparison =
        sortField === 'name'
          ? compareValues(a.name, b.name)
          : compareValues(VALUE_OF[sortField](a), VALUE_OF[sortField](b));
      return sortDirection === 'asc' ? comparison : -comparison;
    });
    return out;
  }, [rows, sortField, sortDirection]);

  const operating = (value: number) => (
    <PartialTotal total={{ value, ...completeness }} displayCurrency={reportingCurrency}>
      {formatCurrency(value)}
    </PartialTotal>
  );
  const realizedFigure = (value: number) => (
    <PartialTotal
      total={realizedCompleteness(value, realized)}
      displayCurrency={reportingCurrency}
      explanation={explanations.realized}
    >
      {formatCurrency(value)}
    </PartialTotal>
  );

  return (
    <div className="overflow-x-auto">
      <table role="table" className={`block ${TABLE_CLASS} sm:table`}>
        <thead role="rowgroup" className="block bg-gray-50 dark:bg-gray-900/50 sm:table-header-group">
          <tr role="row" className="flex flex-wrap gap-x-2 gap-y-1 px-2 py-2 sm:hidden">
            {sortColumns.map((col) => (
              <SortableHeader<RealizedSortField>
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
          <tr role="row" className="hidden sm:table-row">
            {sortColumns.map((col) => (
              <SortableHeader<RealizedSortField>
                key={col.field}
                field={col.field}
                sortField={sortField}
                sortDirection={sortDirection}
                onSort={handleSort}
                align={col.align}
                className={HEADER_CLASS}
              >
                {col.label}
              </SortableHeader>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className={`block ${TABLE_BODY_CLASS} sm:table-row-group`}>
          {sorted.map((row) => (
            <tr
              key={row.name}
              role="row"
              tabIndex={0}
              className={`grid grid-cols-3 items-start gap-x-3 gap-y-1.5 px-4 py-3 cursor-pointer ${HOVER_ROW_ON_CARD} ${INTERACTIVE_ROW_FOCUS_CLASS} sm:table-row sm:p-0`}
              onClick={() => onOpenMonth(row)}
              onKeyDown={activateOnKey(() => onOpenMonth(row))}
            >
              <td role="cell" className="col-start-1 row-start-1 p-0 text-sm font-medium text-gray-900 dark:text-gray-100 sm:table-cell sm:px-4 sm:py-3">
                {row.fullName}
              </td>
              <td role="cell" className={`col-start-3 row-start-1 text-green-600 dark:text-green-400 ${MONEY_CELL}`}>
                <CellLabel className={CAPTION_CLASS}>{t('incomeVsExpenses.colIncome')}</CellLabel>
                {formatCurrency(row.Income)}
              </td>
              <td role="cell" className={`col-start-3 row-start-2 text-red-600 dark:text-red-400 ${MONEY_CELL}`}>
                <CellLabel className={CAPTION_CLASS}>{t('incomeVsExpenses.colExpenses')}</CellLabel>
                {formatCurrency(row.Expenses)}
              </td>
              <td role="cell" className={`col-start-1 col-span-2 row-start-2 ${signed(row.Savings)} ${MONEY_CELL}`}>
                <CellLabel className={CAPTION_CLASS}>{t('incomeVsExpenses.colOperatingResult')}</CellLabel>
                {formatCurrency(row.Savings)}
              </td>
              <td role="cell" className={`col-start-1 col-span-2 row-start-3 text-green-600 dark:text-green-400 ${MONEY_CELL}`}>
                <CellLabel className={CAPTION_CLASS}>{t('incomeVsExpenses.colRealizedGains')}</CellLabel>
                {formatCurrency(row.RealizedGains)}
              </td>
              <td role="cell" className={`col-start-3 row-start-3 text-red-600 dark:text-red-400 ${MONEY_CELL}`}>
                <CellLabel className={CAPTION_CLASS}>{t('incomeVsExpenses.colRealizedLosses')}</CellLabel>
                {formatCurrency(row.RealizedLosses)}
              </td>
              {/* The total result is the figure the row is read for: it takes
                  the middle of line 1 beside the month. */}
              <td role="cell" className={`col-start-2 row-start-1 font-medium ${signed(row.TotalResult)} ${MONEY_CELL}`}>
                <CellLabel className={CAPTION_CLASS}>{t('incomeVsExpenses.colTotalResult')}</CellLabel>
                {formatCurrency(row.TotalResult)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot role="rowgroup" className="block bg-gray-50 dark:bg-gray-900/50 sm:table-footer-group">
          <tr role="row" className="grid grid-cols-3 items-start gap-x-3 gap-y-1.5 px-4 py-3 sm:table-row sm:p-0">
            <td role="cell" className="col-start-1 row-start-1 p-0 text-sm font-bold text-gray-900 dark:text-gray-100 sm:table-cell sm:px-4 sm:py-3">
              {t('incomeVsExpenses.total')}
            </td>
            <td role="cell" className={`col-start-3 row-start-1 font-bold text-green-600 dark:text-green-400 ${MONEY_CELL}`}>
              <CellLabel className={CAPTION_CLASS}>{t('incomeVsExpenses.colIncome')}</CellLabel>
              {operating(totals.totalIncome)}
            </td>
            <td role="cell" className={`col-start-3 row-start-2 font-bold text-red-600 dark:text-red-400 ${MONEY_CELL}`}>
              <CellLabel className={CAPTION_CLASS}>{t('incomeVsExpenses.colExpenses')}</CellLabel>
              {operating(totals.totalExpenses)}
            </td>
            <td role="cell" className={`col-start-1 col-span-2 row-start-2 font-bold ${signed(totals.totalSavings)} ${MONEY_CELL}`}>
              <CellLabel className={CAPTION_CLASS}>{t('incomeVsExpenses.colOperatingResult')}</CellLabel>
              {operating(totals.totalSavings)}
            </td>
            <td role="cell" className={`col-start-1 col-span-2 row-start-3 font-bold text-green-600 dark:text-green-400 ${MONEY_CELL}`}>
              <CellLabel className={CAPTION_CLASS}>{t('incomeVsExpenses.colRealizedGains')}</CellLabel>
              {realizedFigure(realized.knownGains)}
            </td>
            <td role="cell" className={`col-start-3 row-start-3 font-bold text-red-600 dark:text-red-400 ${MONEY_CELL}`}>
              <CellLabel className={CAPTION_CLASS}>{t('incomeVsExpenses.colRealizedLosses')}</CellLabel>
              {realizedFigure(realized.knownLosses)}
            </td>
            <td role="cell" className={`col-start-2 row-start-1 font-bold ${signed(realized.knownTotalResult)} ${MONEY_CELL}`}>
              <CellLabel className={CAPTION_CLASS}>{t('incomeVsExpenses.colTotalResult')}</CellLabel>
              <PartialTotal
                total={totalResultCompleteness(realized.knownTotalResult, realized, completeness)}
                displayCurrency={reportingCurrency}
                explanation={explanations.total}
              >
                {formatCurrency(realized.knownTotalResult)}
              </PartialTotal>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
