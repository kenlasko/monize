'use client';

import { useTranslations } from 'next-intl';
import type { BudgetCategory, CategoryBreakdown } from '@/types/budget';

import { clamp } from '@/lib/clamp';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { CARD_CLASS } from '@/components/ui/Card';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
interface Budget503020SummaryProps {
  budgetCategories: BudgetCategory[];
  categoryBreakdown: CategoryBreakdown[];
  /** `null` when an income row had no exchange rate: the shares are unknown. */
  totalIncome: number | null;
  /** The translated cause beside an unknown SPENT figure (the expense pairs). */
  partialReason?: string;
  /** The cause beside an unknown income or budget (the income pairs). */
  incomeReason?: string;
  formatCurrency: (amount: number) => string;
}

const GROUPS = [
  { key: 'NEED', target: 50, color: 'bg-blue-500 dark:bg-blue-400' },
  { key: 'WANT', target: 30, color: 'bg-purple-500 dark:bg-purple-400' },
  { key: 'SAVING', target: 20, color: 'bg-green-500 dark:bg-green-400' },
] as const;

export function Budget503020Summary({
  budgetCategories,
  categoryBreakdown,
  totalIncome,
  partialReason,
  incomeReason,
  formatCurrency,
}: Budget503020SummaryProps) {
  const t = useTranslations('budgets');
  const { formatPercentTrimmed } = useNumberFormat();
  // Build a map from budgetCategoryId to categoryGroup
  const groupMap = new Map<string, string>();
  for (const bc of budgetCategories) {
    // The effective group: the line's own, else its category's Mark as.
    const group = bc.effectiveCategoryGroup ?? bc.categoryGroup;
    if (group) {
      groupMap.set(bc.id, group);
    }
  }

  // Compute spent by group from categoryBreakdown
  const groupTotals = new Map<string, { budgeted: number; spent: number; complete: boolean; budgetedComplete: boolean }>();
  for (const group of GROUPS) {
    groupTotals.set(group.key, { budgeted: 0, spent: 0, complete: true, budgetedComplete: true });
  }

  for (const cat of categoryBreakdown) {
    if (cat.isIncome) continue;
    const group = groupMap.get(cat.budgetCategoryId);
    if (group && groupTotals.has(group)) {
      const current = groupTotals.get(group)!;
      current.budgeted += cat.budgeted;
      current.spent += cat.spent;
      if (cat.valuationComplete === false) current.complete = false;
      if (cat.budgetedComplete === false) current.budgetedComplete = false;
    }
  }

  if (totalIncome !== null && totalIncome <= 0) return null;
  const incomeKnown = totalIncome !== null;

  return (
    <div className={`${CARD_CLASS} p-4 sm:p-6`}>
      <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-4">
        {t('summary503020.title')}
      </h3>
      <div className="space-y-4">
        {GROUPS.map((group) => {
          const data = groupTotals.get(group.key)!;
          // A share needs the income and every line of the group known.
          const spentKnown = incomeKnown && data.complete;
          const actualPercent = spentKnown ? Math.round((data.spent / totalIncome) * 100) : 0;
          const budgetedKnown = incomeKnown && data.budgetedComplete;
          const budgetedPercent = budgetedKnown ? Math.round((data.budgeted / totalIncome) * 100) : 0;
          const diff = actualPercent - group.target;

          let statusColor: string;
          if (Math.abs(diff) <= 5) {
            statusColor = 'text-green-600 dark:text-green-400';
          } else if (Math.abs(diff) <= 10) {
            statusColor = 'text-yellow-600 dark:text-yellow-400';
          } else {
            statusColor = 'text-red-600 dark:text-red-400';
          }

          const barWidth = clamp(actualPercent, 0, 100);

          return (
            <div key={group.key}>
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
                    {t(`summary503020.groups.${group.key}`)}
                  </span>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {t('summary503020.target', { percent: formatPercentTrimmed(group.target) })}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {spentKnown ? (
                    <>
                      <span className={`text-sm font-medium ${statusColor}`}>
                        {formatPercentTrimmed(actualPercent)}
                      </span>
                      <span className="text-xs text-gray-500 dark:text-gray-400">
                        {formatCurrency(data.spent)}
                      </span>
                    </>
                  ) : (
                    <UnknownAmount reasonText={incomeKnown ? partialReason : (incomeReason ?? partialReason)} />
                  )}
                </div>
              </div>
              <div className="relative w-full h-3 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                {/* A 0% bar would read as a measurement: the fill is drawn only
                    for a known share. */}
                {spentKnown && (
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${group.color}`}
                    style={{ width: `${barWidth}%` }}
                  />
                )}
                {/* Target marker */}
                <div
                  className="absolute top-0 h-full w-px bg-gray-500/60 dark:bg-gray-400/60"
                  style={{ left: `${group.target}%` }}
                  title={t('summary503020.target', { percent: formatPercentTrimmed(group.target) })}
                />
              </div>
              <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                {budgetedKnown ? (
                  t('summary503020.budgeted', { percent: formatPercentTrimmed(budgetedPercent), amount: formatCurrency(data.budgeted) })
                ) : (
                  <UnknownAmount reasonText={incomeReason ?? partialReason} />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
