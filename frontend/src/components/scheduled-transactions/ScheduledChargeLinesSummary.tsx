'use client';

import { useTranslations } from 'next-intl';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { sumMoney } from '@/lib/format';
import { CHARGE_ENTRY_DECIMALS } from '@/lib/investment-charges';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';

interface ScheduledChargeLinesSummaryProps {
  schedule: Pick<
    ScheduledTransaction,
    'investmentCharges' | 'investmentIncomeCategory' | 'currencyCode'
  >;
}

/**
 * A scheduled trade's template fees and taxes and its income category, read
 * only, in the Post and override dialogs (`docs/specs/investment-charges.md`
 * sections 7.4 and 13): every occurrence posts them as they stand, and an
 * occurrence's dialogs do not edit them. Nothing when the schedule holds
 * neither.
 */
export function ScheduledChargeLinesSummary({ schedule }: ScheduledChargeLinesSummaryProps) {
  const t = useTranslations('scheduledTransactions');
  const tInv = useTranslations('investments');
  const { formatCurrency } = useNumberFormat();
  const lines = [...(schedule.investmentCharges ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  const income = schedule.investmentIncomeCategory ?? null;
  if (lines.length === 0 && !income) return null;
  const total = sumMoney(
    lines.map((line) => Number(line.amount) || 0),
    CHARGE_ENTRY_DECIMALS,
  );

  return (
    <div
      data-testid="scheduled-charges-summary"
      className="space-y-1 rounded border border-gray-200 px-3 py-2 text-sm dark:border-gray-700"
    >
      {lines.length > 0 && (
        <>
          <div className="font-medium text-gray-700 dark:text-gray-300">{tInv('charges.heading')}</div>
          <ul className="space-y-0.5">
            {lines.map((line) => {
              const name = line.memo?.trim() || line.category?.name || null;
              return (
                <li key={line.id} className="flex justify-between gap-4 text-gray-700 dark:text-gray-300">
                  <span className="min-w-0 truncate">
                    <span>{line.kind === 'TAX' ? tInv('charges.kindTax') : tInv('charges.kindFee')}</span>
                    {name && <span className="ml-2 text-gray-500 dark:text-gray-400">{name}</span>}
                  </span>
                  <span className="shrink-0">{formatCurrency(Number(line.amount), schedule.currencyCode)}</span>
                </li>
              );
            })}
          </ul>
          {lines.length > 1 && (
            <div className="text-right text-xs text-gray-500 dark:text-gray-400">
              {tInv('charges.totalCharges', { amount: formatCurrency(total, schedule.currencyCode) })}
            </div>
          )}
        </>
      )}
      {income && (
        <div className="flex justify-between gap-4 text-gray-700 dark:text-gray-300">
          <span>{tInv('transactionForm.incomeCategory')}</span>
          <span className="min-w-0 truncate">{income.name}</span>
        </div>
      )}
      <p className="text-xs text-gray-500 dark:text-gray-400">{t('chargesFromSchedule')}</p>
    </div>
  );
}
