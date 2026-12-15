'use client';

import { useTranslations } from 'next-intl';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { useNumberFormat } from '@/hooks/useNumberFormat';

interface RetirementPlanAmountProps {
  /** The server's figure; null when a row had no rate into the plan's currency. */
  value: number | null;
  /** What did convert, shown labelled as partial when `value` is null. */
  knownValue: number;
  missingCurrencies: string[];
  currencyCode: string;
}

/** A plan figure in the plan's currency: the figure itself, or the known part marked as partial. */
export function RetirementPlanAmount({ value, knownValue, missingCurrencies, currencyCode }: RetirementPlanAmountProps) {
  const t = useTranslations('taxes.retirement');
  const { formatCurrency } = useNumberFormat();

  if (value !== null) return <>{formatCurrency(value, currencyCode)}</>;
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-1">
      <PartialTotal
        total={{ value: knownValue, missingCurrencies, excludedCount: Math.max(missingCurrencies.length, 1) }}
        displayCurrency={currencyCode}
        explanation={t('partial.explanation', { currencies: missingCurrencies.join(', '), currency: currencyCode })}
      >
        {formatCurrency(knownValue, currencyCode)}
      </PartialTotal>
      <span className="text-xs text-gray-500 dark:text-gray-400">{t('partial.label')}</span>
    </span>
  );
}
