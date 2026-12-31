'use client';

import { useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import type { InstitutionLogoData } from '@/components/institutions/InstitutionLogo';
import { useInstitutionLogos } from '@/hooks/useInstitutionLogos';
import type { AccountFacetName, AccountFacets } from '@/lib/account-scope';
import { formatAccountType } from '@/lib/account-utils';
import type { AccountType } from '@/types/account';

const TAX_KEYS: Record<string, string> = { yes: 'taxAdvantaged', no: 'taxable' };

/** Account criteria in words, for the picker's chips and its trigger. */
export function useAccountFacetText(): {
  /** One value: "TD", "Credit Card", "Taxable". `null` while an institution's name is not known. */
  valueText: (name: AccountFacetName, value: string) => string | null;
  /** Every criterion on: "TD; Credit Card". */
  facetsText: (facets: AccountFacets) => string;
  /** Institutions in use without a name: gone, or none could be read. */
  unnamedText: (count: number) => string;
  /** The institution a pill draws the logo of, once it is known. */
  institutionOf: (id: string) => InstitutionLogoData | undefined;
} {
  const tc = useTranslations('common');
  const t = useTranslations('transactions');
  const institutions = useInstitutionLogos();

  const valueText = useCallback(
    (name: AccountFacetName, value: string): string | null => {
      switch (name) {
        case 'institutionIds':
          return institutions.get(value)?.name ?? null;
        case 'accountTypes':
          return formatAccountType(value as AccountType, tc);
        case 'taxAdvantaged':
          return t(`filter.accountRules.${TAX_KEYS[value] ?? 'tax'}`);
        case 'status':
          return t(`filter.accountRules.${value === 'closed' ? 'closed' : 'active'}`);
      }
    },
    [institutions, t, tc],
  );

  return useMemo(
    () => ({
      valueText,
      unnamedText: (count) =>
        institutions.size > 0 ? t('deleted.unknown') : tc('multiSelect.selectedCount', { count }),
      institutionOf: (id) => institutions.get(id),
      facetsText: (facets) =>
        [
          ...facets.institutionIds.map((id) => ['institutionIds', id] as const),
          ...facets.accountTypes.map((type) => ['accountTypes', type] as const),
          ...(facets.taxAdvantaged ? [['taxAdvantaged', facets.taxAdvantaged] as const] : []),
          ...(facets.status ? [['status', facets.status] as const] : []),
        ]
          .map(([name, value]) => valueText(name, value) ?? tc('accountPicker.criteria.institutionIds'))
          .join(tc('filters.separator')),
    }),
    [valueText, institutions, t, tc],
  );
}
