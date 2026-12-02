'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { UnknownAmount } from '@/components/ui/UnknownAmount';
import { isComplete, type ConvertedTotal } from '@/lib/currency-total';

type Completeness = Pick<ConvertedTotal, 'missingCurrencies' | 'excludedCount'>;

/**
 * The Savings Rate is a ratio of two totals, so it has no subtotal form: a rate
 * over the known parts reads as the real one (80% where the full figure is 60%).
 * `null` while any component is left out; the reason is what the reader needs to
 * fix it (financial-calculation-contract.md section 1.3).
 */
export function savingsRateOf(
  income: number,
  net: number,
  completeness: Completeness,
): number | null {
  if (!isComplete({ value: 0, ...completeness })) return null;
  return income > 0 ? (net / income) * 100 : 0;
}

/** Why the rate is withheld, as one sentence for a tooltip, a PDF note or a CSV cell. */
export function useSavingsRateWithheldText() {
  const t = useTranslations('reports');
  return useCallback(
    (c: Completeness): string =>
      c.missingCurrencies.length > 0
        ? t('incomeVsExpenses.savingsRateWithheld', { currencies: c.missingCurrencies.join(', ') })
        : t('incomeVsExpenses.savingsRateWithheldExcluded', { count: c.excludedCount }),
    [t],
  );
}

interface SavingsRateFigureProps {
  rate: number | null;
  completeness: Completeness;
  format: (rate: number) => string;
}

export function SavingsRateFigure({ rate, completeness, format }: SavingsRateFigureProps) {
  const withheldText = useSavingsRateWithheldText();
  if (rate !== null) return <>{format(rate)}</>;
  return <UnknownAmount reasonText={withheldText(completeness)} />;
}
