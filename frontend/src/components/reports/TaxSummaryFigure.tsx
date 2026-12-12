'use client';

import { useTranslations } from 'next-intl';
import { PartialTotal } from '@/components/ui/PartialTotal';
import { useNumberFormat } from '@/hooks/useNumberFormat';

interface TaxSummaryFigureProps {
  /** The server's figure, or `null` when a component could not be converted. */
  value: number | null;
  /** The part that converted; shown, marked as partial, only while `value` is `null`. */
  known: number;
  /** Source currencies with no rate behind this figure. */
  missingCurrencies: readonly string[];
  /** The report's currency. */
  currency: string;
}

/**
 * One Tax Summary figure in the report's currency. A `null` figure is never
 * drawn as 0: its known subtotal is shown through `PartialTotal`, whose
 * tooltip names the currencies that had no rate and where to add one
 * (`docs/financial-calculation-contract.md` section 1.3).
 */
export function TaxSummaryFigure({ value, known, missingCurrencies, currency }: TaxSummaryFigureProps) {
  const t = useTranslations('reports');
  const { formatCurrency } = useNumberFormat();
  if (value !== null) return <>{formatCurrency(value, currency)}</>;
  const currencies = missingCurrencies.join(', ');
  return (
    <PartialTotal
      total={{
        value: known,
        missingCurrencies: [...missingCurrencies],
        // The marker needs one cause; the explanation below names it.
        excludedCount: missingCurrencies.length > 0 ? 0 : 1,
      }}
      displayCurrency={currency}
      explanation={
        missingCurrencies.length > 0
          ? t('taxSummary.partialFigure', {
              currencies,
              displayCurrency: currency,
            })
          : t('taxSummary.partialFigureGeneric', { displayCurrency: currency })
      }
    >
      {formatCurrency(known, currency)}
    </PartialTotal>
  );
}
