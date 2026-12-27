import { useCallback } from 'react';
import { useTranslations } from 'next-intl';

/** The fields of a country rollup bucket that name it. */
export interface CountryName {
  country: string;
  countryKey?: string | null;
}

/**
 * The reader's name for a country bucket: account cash in their language, any
 * other name as it is stored. One hook so every surface that draws the country
 * look-through names its buckets the same way.
 */
export function useCountryLabel(): (item: CountryName) => string {
  const t = useTranslations('investments');
  return useCallback(
    (item: CountryName) =>
      item.countryKey === 'cash' ? t('assetClasses.cash') : item.country,
    [t],
  );
}
