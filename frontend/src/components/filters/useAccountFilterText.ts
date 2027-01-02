'use client';

import { useCallback, useMemo } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { AccountFilterState } from '@/components/filters/account-filter-source';
import { useFilterText, type FilterValue } from '@/components/filters/useFilterText';
import type { AccountStatusFilter } from '@/lib/account-scope';
import { formatAccountType } from '@/lib/account-utils';
import { formatNameList } from '@/lib/helpers/format-name-list';
import { matchesNone } from '@/lib/transaction-filters';
import type { AccountType } from '@/types/account';

type Named = ReadonlyArray<{ id: string; name: string }>;

/** A page's account filters in words: the accounts ticked, or what they have to match. */
export function useAccountFilterText({
  accounts,
  institutions,
}: {
  accounts: Named;
  institutions: Named;
}): (state: AccountFilterState, status: AccountStatusFilter) => FilterValue {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const locale = useLocale();
  const { brief, named: withNames } = useFilterText();
  const named = useMemo(() => {
    const byId = (records: Named) => new Map(records.map(({ id, name }) => [id, name]));
    return { accounts: byId(accounts), institutions: byId(institutions) };
  }, [accounts, institutions]);

  return useCallback(
    (state, status) => {
      const namesIn = (names: ReadonlyMap<string, string>, ids: string[]) =>
        ids.map((id) => names.get(id)).filter((name): name is string => name !== undefined);
      const either = (names: string[]) => formatNameList(locale, names, 'disjunction');
      if (matchesNone(state)) return { value: tc('accountPicker.noAccounts') };
      if (state.accountIds.length > 0) {
        return withNames(namesIn(named.accounts, state.accountIds), state.accountIds.length);
      }
      const parts: string[] = [];
      if (status !== '') parts.push(t(`filter.accountRules.${status}`));
      if (state.institutionIds.length > 0) {
        const names = namesIn(named.institutions, state.institutionIds);
        // One that is gone is said too, or the list would read as complete.
        const some = names.length < state.institutionIds.length ? [...names, t('deleted.unknown')] : names;
        parts.push(names.length > 0 ? either(some) : brief([], state.institutionIds.length));
      }
      if (state.accountTypes.length > 0) {
        parts.push(either(state.accountTypes.map((type) => formatAccountType(type as AccountType, tc))));
      }
      if (state.taxAdvantaged !== '') {
        parts.push(t(`filter.accountRules.${state.taxAdvantaged === 'yes' ? 'taxAdvantaged' : 'taxable'}`));
      }
      return { value: parts.join(', ') };
    },
    [named, brief, withNames, locale, t, tc],
  );
}
