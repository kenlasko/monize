'use client';

import { useTranslations } from 'next-intl';
import { Td, Th } from '@/components/ui/Table';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { gainLossColor } from '@/lib/format';
import type { WizardState } from './BudgetWizard';
import { monthlyToPeriodAmount } from './utils/wizard-period-amount';
import { wizardStateTotals, type WizardPlannedTotals } from './utils/wizard-totals';

const NOTE_CLASS =
  'rounded-lg bg-blue-50 p-4 text-sm text-blue-700 dark:bg-blue-900/20 dark:text-blue-300';

/**
 * Twelve months of a wizard amount, under the monthly figure it belongs to:
 * the same conversion an Annual budget is saved with.
 */
export function AnnualEquivalent({
  amount,
  currencyCode,
}: {
  amount: number;
  currencyCode: string;
}) {
  const t = useTranslations('budgets');
  const { formatCurrency } = useNumberFormat();
  return (
    <div className="text-xs text-gray-500 dark:text-gray-400">
      {t('wizardAmounts.perYear', {
        amount: formatCurrency(monthlyToPeriodAmount(amount, 'ANNUAL', currencyCode), currencyCode),
      })}
    </div>
  );
}

/**
 * The categories step's totals. An income-linked budget's expense amounts are
 * percentages of income, so its totals name no period and have no yearly figure.
 */
export function BudgetWizardTotals({
  totals,
  currencyCode,
  incomeLinked,
}: {
  totals: WizardPlannedTotals;
  currencyCode: string;
  incomeLinked: boolean;
}) {
  const t = useTranslations('budgets');
  const { formatCurrency } = useNumberFormat();
  const figures = [
    {
      key: 'funding',
      label: t('funding.totalFunding'),
      amount: totals.totalIncome,
      color: 'text-green-600 dark:text-green-400',
    },
    {
      key: 'expenses',
      label: t('wizardCategories.totals.totalExpenses'),
      amount: totals.totalExpenses,
      color: 'text-red-600 dark:text-red-400',
    },
    {
      key: 'transfers',
      label: t('wizardCategories.totals.transfers'),
      amount: totals.totalTransfers,
      color: 'text-blue-600 dark:text-blue-400',
    },
    {
      key: 'remaining',
      label: t('wizardCategories.totals.remaining'),
      amount: totals.net,
      color: gainLossColor(totals.net),
    },
  ];
  return (
    <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-gray-200 dark:border-gray-700">
      {!incomeLinked && (
        <h4 className="mb-3 text-center text-sm font-semibold text-gray-900 dark:text-gray-100">
          {t('wizardAmounts.monthlyTotals')}
        </h4>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 text-center">
        {figures.map(({ key, label, amount, color }) => (
          <div key={key}>
            <div className="text-sm text-gray-500 dark:text-gray-400">{label}</div>
            <div className={`text-lg font-semibold ${color}`}>
              {formatCurrency(amount, currencyCode)}
            </div>
            {!incomeLinked && <AnnualEquivalent amount={amount} currencyCode={currencyCode} />}
            {key === 'funding' && (
              <div className="text-xs text-gray-500 dark:text-gray-400">
                {t('funding.parts', {
                  income: formatCurrency(totals.categoryIncome, currencyCode),
                  transfers: formatCurrency(totals.transferFunding, currencyCode),
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Says that an Annual budget saves twelve months of the wizard's monthly
 * amounts; nothing for another type. `withTotals` adds the budget's totals per
 * month and per year, for a step that does not show them itself.
 */
export function BudgetWizardAnnualNote({
  state,
  withTotals = false,
}: {
  state: WizardState;
  withTotals?: boolean;
}) {
  const t = useTranslations('budgets');
  const { formatCurrency } = useNumberFormat();
  if (state.budgetType !== 'ANNUAL') return null;
  if (state.incomeLinked) {
    return (
      <p role="note" className={NOTE_CLASS}>
        {t('wizardAmounts.annualNoteIncomeLinked')}
      </p>
    );
  }

  const { currencyCode } = state;
  const totals = withTotals ? wizardStateTotals(state) : null;
  const rows = totals
    ? [
        { label: t('funding.totalFunding'), amount: totals.totalIncome },
        { label: t('wizardCategories.totals.totalExpenses'), amount: totals.totalExpenses },
        { label: t('wizardCategories.totals.transfers'), amount: totals.totalTransfers },
        { label: t('wizardCategories.totals.remaining'), amount: totals.net },
      ]
    : [];
  return (
    <div role="note" className={NOTE_CLASS}>
      <p>{t('wizardAmounts.annualNote')}</p>
      {rows.length > 0 && (
        <table className="mt-3 w-full">
          <thead>
            <tr>
              <Th className="px-0 py-1">
                <span className="sr-only">{t('wizardAmounts.total')}</span>
              </Th>
              <Th align="right" className="px-0 py-1 pl-2">{t('wizardAmounts.monthlyAmount')}</Th>
              <Th align="right" className="hidden sm:table-cell px-0 py-1 pl-2">{t('wizardAmounts.annualAmount')}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ label, amount }) => (
              <tr key={label}>
                <Th scope="row" className="px-0 py-1 text-sm normal-case tracking-normal">{label}</Th>
                <Td align="right" className="px-0 py-1 pl-2">
                  {formatCurrency(amount, currencyCode)}
                  {/* A phone has no room for the annual column. */}
                  <div className="sm:hidden">
                    <AnnualEquivalent amount={amount} currencyCode={currencyCode} />
                  </div>
                </Td>
                <Td align="right" className="hidden sm:table-cell px-0 py-1 pl-2 font-semibold">
                  {formatCurrency(monthlyToPeriodAmount(amount, 'ANNUAL', currencyCode), currencyCode)}
                </Td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
