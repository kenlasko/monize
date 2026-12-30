import { useCallback, useMemo } from 'react';
import type { AccountStatusFilter } from '@/lib/account-scope';
import type { BillsFilterState, BillsTypeFilter } from '@/lib/bills-filters';
import { BILLS_FILTER_KEYS } from '@/lib/bills-filters-storage';
import type { TriState } from '@/lib/transaction-filters';
import { useLocalStorage } from '@/hooks/useLocalStorage';

const NONE: string[] = [];

/** The Bills & Deposits filters as one value, remembered in this browser. */
export function useBillsFilters(): [BillsFilterState, (next: BillsFilterState) => void] {
  const [type, setType] = useLocalStorage<BillsTypeFilter>(BILLS_FILTER_KEYS.type, 'all');
  const [search, setSearch] = useLocalStorage(BILLS_FILTER_KEYS.search, '');
  const [payeeIds, setPayeeIds] = useLocalStorage<string[]>(BILLS_FILTER_KEYS.payeeIds, NONE);
  const [accountIds, setAccountIds] = useLocalStorage<string[]>(BILLS_FILTER_KEYS.accountIds, NONE);
  const [accountStatus, setAccountStatus] = useLocalStorage<AccountStatusFilter>(
    BILLS_FILTER_KEYS.accountStatus,
    '',
  );
  const [institutionIds, setInstitutionIds] = useLocalStorage<string[]>(
    BILLS_FILTER_KEYS.institutionIds,
    NONE,
  );
  const [accountTypes, setAccountTypes] = useLocalStorage<string[]>(BILLS_FILTER_KEYS.accountTypes, NONE);
  const [taxAdvantaged, setTaxAdvantaged] = useLocalStorage<TriState>(BILLS_FILTER_KEYS.taxAdvantaged, '');
  const [categoryIds, setCategoryIds] = useLocalStorage<string[]>(BILLS_FILTER_KEYS.categoryIds, NONE);

  const filters = useMemo(
    () => ({
      type, search, payeeIds, accountIds, accountStatus, institutionIds, accountTypes, taxAdvantaged, categoryIds,
    }),
    [type, search, payeeIds, accountIds, accountStatus, institutionIds, accountTypes, taxAdvantaged, categoryIds],
  );
  const setFilters = useCallback(
    (next: BillsFilterState) => {
      setType(next.type);
      setSearch(next.search);
      setPayeeIds(next.payeeIds);
      setAccountIds(next.accountIds);
      setAccountStatus(next.accountStatus);
      setInstitutionIds(next.institutionIds);
      setAccountTypes(next.accountTypes);
      setTaxAdvantaged(next.taxAdvantaged);
      setCategoryIds(next.categoryIds);
    },
    [
      setType, setSearch, setPayeeIds, setAccountIds, setAccountStatus, setInstitutionIds, setAccountTypes,
      setTaxAdvantaged, setCategoryIds,
    ],
  );
  return [filters, setFilters];
}
