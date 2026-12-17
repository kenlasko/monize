'use client';

import { useTranslations } from 'next-intl';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { Badge } from '@/components/ui/Badge';
import { Th } from '@/components/ui/Table';
import { useChartDateFormat } from '@/hooks/useChartDateFormat';
import { cn } from '@/lib/utils';
import {
  planCellIsOwn,
  planCellValue,
  type PlanDraft,
  type PlanTotals,
} from '@/lib/budget-plan';
import type { BudgetCategory } from '@/types/budget';

export interface PlanLine {
  line: BudgetCategory;
  name: string;
  editable: boolean;
}

interface BudgetPlanTableProps {
  months: readonly string[];
  income: readonly PlanLine[];
  expense: readonly PlanLine[];
  draft: PlanDraft;
  totals: PlanTotals;
  decimalPlaces: number;
  selected: ReadonlySet<string>;
  onToggle: (lineId: string) => void;
  onToggleAll: (lineIds: readonly string[], select: boolean) => void;
  onCellChange: (lineId: string, month: string, amount: number | null) => void;
  formatCurrency: (amount: number) => string;
}

// The line column stays in view while the twelve months scroll past it.
const STICKY_CELL = 'sticky left-0 z-10 bg-white dark:bg-gray-800';
const FIGURE_CELL = 'px-2 py-1.5 text-right text-sm whitespace-nowrap tabular-nums';
const TOTAL_ROW = 'bg-gray-50 dark:bg-gray-900/40 font-medium text-gray-900 dark:text-gray-100';

/**
 * The annual plan as a grid (docs/specs/budget-monthly-plan.md): each line's
 * twelve months, editable where the line takes a plan, each side's totals and
 * the net cash flow, recomputed from the draft as cells change. A cell that
 * plans the line's own amount reads muted; emptying a cell returns it to that
 * amount.
 */
export function BudgetPlanTable({
  months,
  income,
  expense,
  draft,
  totals,
  decimalPlaces,
  selected,
  onToggle,
  onToggleAll,
  onCellChange,
  formatCurrency,
}: BudgetPlanTableProps) {
  const t = useTranslations('budgets');
  const formatDate = useChartDateFormat();
  const monthLabel = (month: string) => formatDate(`${month}-01`, 'MMM');
  const editableIds = [...income, ...expense].filter((l) => l.editable).map((l) => l.line.id);
  const allSelected = editableIds.length > 0 && editableIds.every((id) => selected.has(id));

  const lineRow = ({ line, name, editable }: PlanLine) => (
    <tr key={line.id} className="border-t border-gray-100 dark:border-gray-700/50">
      <td className={cn(STICKY_CELL, 'px-2 py-1.5')}>
        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-gray-300 dark:border-gray-600"
            checked={selected.has(line.id)}
            disabled={!editable}
            onChange={() => onToggle(line.id)}
            aria-label={t('plan.selectLine', { name })}
          />
          <span className="text-sm text-gray-900 dark:text-gray-100 whitespace-nowrap">{name}</span>
          {!editable && (
            <Badge variant="gray" size="sm">
              {t('plan.rollsOver')}
            </Badge>
          )}
        </div>
      </td>
      {months.map((month) => {
        const value = planCellValue(line, draft, month);
        const own = planCellIsOwn(line, draft, month);
        return (
          <td key={month} className="px-1 py-1 text-right">
            {editable ? (
              <CurrencyInput
                value={value}
                onChange={(next) => onCellChange(line.id, month, next === undefined ? null : next)}
                decimalPlaces={decimalPlaces}
                allowNegative={false}
                allowCalculator={false}
                aria-label={t('plan.cellLabel', { name, month: monthLabel(month) })}
                className={cn('w-28 px-2! text-sm! text-right', own ? '' : 'text-gray-400! dark:text-gray-500!')}
              />
            ) : (
              <span className="px-2 text-sm text-gray-600 dark:text-gray-400 whitespace-nowrap tabular-nums">
                {formatCurrency(value)}
              </span>
            )}
          </td>
        );
      })}
      <td className={cn(FIGURE_CELL, 'font-medium text-gray-900 dark:text-gray-100')}>
        {formatCurrency(totals.lineYear[line.id] ?? 0)}
      </td>
    </tr>
  );

  const totalRow = (label: string, values: readonly number[], year: number, key: string) => (
    <tr key={key} className={cn('border-t border-gray-200 dark:border-gray-700', TOTAL_ROW)}>
      <th scope="row" className={cn(STICKY_CELL, 'bg-gray-50 dark:bg-gray-900 px-2 py-2 text-left text-sm')}>
        {label}
      </th>
      {values.map((value, i) => (
        <td key={months[i]} className={FIGURE_CELL}>
          {formatCurrency(value)}
        </td>
      ))}
      <td className={FIGURE_CELL}>{formatCurrency(year)}</td>
    </tr>
  );

  const section = (title: string, lines: readonly PlanLine[], key: string) => (
    <tr key={key}>
      <th
        scope="colgroup"
        colSpan={months.length + 2}
        className={cn(STICKY_CELL, 'px-2 pt-4 pb-1 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400')}
      >
        {title}
        {lines.length === 0 && (
          <span className="ml-2 normal-case font-normal">{t('plan.noLines')}</span>
        )}
      </th>
    </tr>
  );

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-gray-200 dark:border-gray-700">
            <Th className={cn(STICKY_CELL, 'px-2')}>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-gray-300 dark:border-gray-600"
                  checked={allSelected}
                  disabled={editableIds.length === 0}
                  onChange={() => onToggleAll(editableIds, !allSelected)}
                  aria-label={t('plan.selectAll')}
                />
                {t('plan.colLine')}
              </div>
            </Th>
            {months.map((month) => (
              <Th key={month} align="right" className="px-2">
                {monthLabel(month)}
              </Th>
            ))}
            <Th align="right" className="px-2">
              {t('plan.colYear')}
            </Th>
          </tr>
        </thead>
        <tbody>
          {section(t('plan.income'), income, 'income-heading')}
          {income.map(lineRow)}
          {totalRow(t('plan.totalIncome'), totals.income, totals.incomeYear, 'income-total')}
          {section(t('plan.expenses'), expense, 'expense-heading')}
          {expense.map(lineRow)}
          {totalRow(t('plan.totalExpenses'), totals.expense, totals.expenseYear, 'expense-total')}
          {totalRow(t('plan.netCashFlow'), totals.net, totals.netYear, 'net')}
        </tbody>
      </table>
    </div>
  );
}
