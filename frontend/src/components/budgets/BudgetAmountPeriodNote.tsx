'use client';

import { useTranslations } from 'next-intl';
import type { BudgetType } from '@/types/budget';

interface BudgetAmountPeriodNoteProps {
  /** The budget's type; a Monthly budget's amount needs no note. */
  budgetType?: BudgetType;
}

/**
 * Says which period a line's amount covers on a budget that is not monthly:
 * an Annual budget's amount is per year and a Pay Period budget's per pay
 * period, and each month plans its share (#2710 M-14). A percentage of income
 * is not scaled, so the caller leaves the note out beside one.
 */
export function BudgetAmountPeriodNote({ budgetType }: BudgetAmountPeriodNoteProps) {
  const t = useTranslations('budgets');
  if (budgetType !== 'ANNUAL' && budgetType !== 'PAY_PERIOD') return null;
  return (
    <p className="text-xs text-gray-500 dark:text-gray-400 -mt-2">
      {t(`amountPeriod.${budgetType}`)}
    </p>
  );
}
