'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { formatNameList } from '@/lib/helpers/format-name-list';

interface RetirementPlanMissingRatesProps {
  currencies: string[];
  currencyCode: string;
}

/** Names the currencies a figure is partial for and what to do about it. */
export function RetirementPlanMissingRates({ currencies, currencyCode }: RetirementPlanMissingRatesProps) {
  const t = useTranslations('taxes.retirement');
  const locale = useLocale();
  if (currencies.length === 0) return null;
  return (
    <p className="text-xs text-amber-700 dark:text-amber-400">
      {t('partial.missingRates', { currencies: formatNameList(locale, currencies), currency: currencyCode })}{' '}
      <Link href="/currencies" className="underline hover:no-underline">
        {t('partial.currenciesLink')}
      </Link>
    </p>
  );
}
