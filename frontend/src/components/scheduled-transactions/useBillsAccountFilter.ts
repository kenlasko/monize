import { useMemo } from 'react';
import type { AccountFilterSource } from '@/components/filters/account-filter-source';
import { useAccountFilterOptions } from '@/hooks/useAccountFilterOptions';
import { accountMatchesFacets } from '@/lib/account-scope';
import { billsAccountFacets, withoutBillsFilter, type BillsFilterState } from '@/lib/bills-filters';
import type { Account } from '@/types/account';

/** The Bills & Deposits account filters, as the filter panel's account section takes them. */
export function useBillsAccountFilter(
  value: BillsFilterState,
  /** Every account, an investment pair as one (`billsAccounts`). */
  accounts: Account[],
  patch: (patch: Partial<BillsFilterState>) => void,
): AccountFilterSource {
  const accountFacets = useMemo(() => billsAccountFacets(value), [value]);
  const filteredAccounts = useMemo(
    () => accounts.filter((account) => accountMatchesFacets(account, accountFacets)),
    [accounts, accountFacets],
  );
  const accountFilterOptions = useAccountFilterOptions(filteredAccounts);
  return {
    filterState: value,
    accountFacets,
    filteredAccounts,
    accountFilterOptions,
    filterAccountStatus: value.accountStatus,
    setFilterAccountStatus: (accountStatus) => patch({ accountStatus }),
    statusIsFilter: true,
    patchFilters: patch,
    applyAccountFilter: ({ facets }, matches) =>
      patch({
        accountIds: facets ? [] : matches,
        accountStatus: facets?.status ?? '',
        institutionIds: [...(facets?.institutionIds ?? [])],
        accountTypes: [...(facets?.accountTypes ?? [])],
        taxAdvantaged: facets?.taxAdvantaged ?? '',
      }),
    removeAccountFilter: () => patch(withoutBillsFilter('accounts')),
  };
}
