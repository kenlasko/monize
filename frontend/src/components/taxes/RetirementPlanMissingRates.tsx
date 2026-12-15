'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';

interface RetirementPlanMissingRatesProps {
  currencies: string[];
  currencyCode: string;
}

/** Names the currencies a figure is partial for and what to do about it. */
export function RetirementPlanMissingRates({ currencies, currencyCode }: RetirementPlanMissingRatesProps) {
  const t = useTranslations('taxes.retirement');
  if (currencies.length === 0) return null;
  return (
    <p className="text-xs text-amber-700 dark:text-amber-400">
      {t('partial.missingRates', { currencies: currencies.join(', '), currency: currencyCode })}{' '}
      <Link href="/currencies" className="underline hover:no-underline">
        {t('partial.currenciesLink')}
      </Link>
    </p>
  );
}
