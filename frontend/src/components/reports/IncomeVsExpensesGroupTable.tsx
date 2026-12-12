'use client';

import { useTranslations } from 'next-intl';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { INTERACTIVE_ROW_FOCUS_CLASS, activateOnKey } from '@/components/ui/interactive-row';
import { TABLE_BODY_CLASS, TABLE_CLASS, Td, Th } from '@/components/ui/Table';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import type { IncomeExpenseCategoryGroupBucket, IncomeExpenseTotals } from '@/types/built-in-reports';

interface IncomeVsExpensesGroupTableProps {
  groups: IncomeExpenseCategoryGroupBucket[];
  /** The report's All figures, the footer row. */
  totals: IncomeExpenseTotals;
  completeness: { missingCurrencies: string[]; excludedCount: number };
  reportingCurrency: string;
  /** Where a group row opens Transactions, or null where it cannot say the group exactly. */
  drillHref: (group: IncomeExpenseCategoryGroupBucket) => string | null;
  onDrill: (href: string) => void;
}

/**
 * Income vs Expenses by effective category group (`groupBy=categoryGroup`):
 * one row per group with the window's income, expenses and net, each as the
 * server worked it out (a group missing a rate shows its known part marked as
 * partial, and never blanks another group). The footer is the All figure, not
 * a sum of the rows. A group row opens Transactions where `drillHref` gives
 * it a link (the report's search for that group); a row without one is not
 * clickable.
 */
export function IncomeVsExpensesGroupTable({
  groups,
  totals,
  completeness,
  reportingCurrency,
  drillHref,
  onDrill,
}: IncomeVsExpensesGroupTableProps) {
  const t = useTranslations('reports');
  const { formatCurrencyCompact: formatCurrency } = useNumberFormat();
  const cells = (
    figures: IncomeExpenseTotals,
    partial: { missingCurrencies: string[]; excludedCount: number },
    cellClass = '',
  ) =>
    [
      { key: 'income', value: figures.knownIncome },
      { key: 'expenses', value: figures.knownExpenses },
      { key: 'net', value: figures.knownNet },
    ].map(({ key, value }) => (
      <Td key={key} align="right" className={`whitespace-nowrap ${cellClass}`}>
        <PartialTotal total={{ value, ...partial }} displayCurrency={reportingCurrency}>
          {formatCurrency(value)}
        </PartialTotal>
      </Td>
    ));

  return (
    <div className="overflow-x-auto">
      <table className={TABLE_CLASS}>
        <thead>
          <tr>
            <Th>{t('categoryGroupReport.colGroup')}</Th>
            <Th align="right">{t('incomeVsExpenses.colIncome')}</Th>
            <Th align="right">{t('incomeVsExpenses.colExpenses')}</Th>
            <Th align="right">{t('categoryGroupReport.colNet')}</Th>
          </tr>
        </thead>
        <tbody className={TABLE_BODY_CLASS}>
          {groups.map((group) => {
            const href = drillHref(group);
            return (
              <tr
                key={group.categoryGroupId ?? 'none'}
                tabIndex={href ? 0 : undefined}
                className={href ? `cursor-pointer ${HOVER_ROW_ON_CARD} ${INTERACTIVE_ROW_FOCUS_CLASS}` : undefined}
                onClick={href ? () => onDrill(href) : undefined}
                onKeyDown={href ? activateOnKey(() => onDrill(href)) : undefined}
              >
                <Td className="font-medium">
                  {group.categoryGroupName ?? t('categoryGroupReport.noGroup')}
                </Td>
                {cells(group.totals, group)}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="bg-gray-50 dark:bg-gray-900/50">
            <Td className="font-bold">{t('categoryGroupReport.total')}</Td>
            {cells(totals, completeness, 'font-bold')}
          </tr>
        </tfoot>
      </table>
      <p className="mt-4 text-xs text-gray-500 dark:text-gray-400">
        {t('categoryGroupReport.groupsNote')}
      </p>
    </div>
  );
}
