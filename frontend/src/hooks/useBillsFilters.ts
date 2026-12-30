import { useCallback, useMemo } from 'react';
import type { AccountStatusFilter } from '@/lib/account-scope';
import { EMPTY_BILLS_FILTERS, type BillsFilterState, type BillsTypeFilter } from '@/lib/bills-filters';
import type { TriState } from '@/lib/transaction-filters';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { useAuthStore } from '@/store/authStore';

const STORAGE_KEYS = {
  type: 'monize-bills-filter-type',
  search: 'monize-bills-name-search',
  payeeIds: 'monize-bills-payee-ids',
  accountIds: 'monize-bills-account-ids',
  accountStatus: 'monize-bills-account-status',
  institutionIds: 'monize-bills-institution-ids',
  accountTypes: 'monize-bills-account-types',
  taxAdvantaged: 'monize-bills-tax-advantaged',
  categoryIds: 'monize-bills-category-ids',
  owner: 'monize-bills-filters-owner',
} as const;

const NONE: string[] = [];

/**
 * The Bills & Deposits filters as one value, remembered in this browser for the
 * person who set them, on the bills they were set on: for anybody else here
 * they are none.
 */
export function useBillsFilters(): [BillsFilterState, (next: BillsFilterState) => void] {
  const [type, setType] = useLocalStorage<BillsTypeFilter>(STORAGE_KEYS.type, 'all');
  const [search, setSearch] = useLocalStorage(STORAGE_KEYS.search, '');
  const [payeeIds, setPayeeIds] = useLocalStorage<string[]>(STORAGE_KEYS.payeeIds, NONE);
  const [accountIds, setAccountIds] = useLocalStorage<string[]>(STORAGE_KEYS.accountIds, NONE);
  const [accountStatus, setAccountStatus] = useLocalStorage<AccountStatusFilter>(
    STORAGE_KEYS.accountStatus,
    '',
  );
  const [institutionIds, setInstitutionIds] = useLocalStorage<string[]>(
    STORAGE_KEYS.institutionIds,
    NONE,
  );
  const [accountTypes, setAccountTypes] = useLocalStorage<string[]>(STORAGE_KEYS.accountTypes, NONE);
  const [taxAdvantaged, setTaxAdvantaged] = useLocalStorage<TriState>(STORAGE_KEYS.taxAdvantaged, '');
  const [categoryIds, setCategoryIds] = useLocalStorage<string[]>(STORAGE_KEYS.categoryIds, NONE);
  const [owner, setOwner] = useLocalStorage<string | null>(STORAGE_KEYS.owner, null);
  // Somebody acting for another person is neither of the two on their own.
  const person = useAuthStore((s) =>
    s.user === null ? null : s.actingAsUserId === null ? s.user.id : `${s.user.id}:${s.actingAsUserId}`,
  );
  const isOthers = owner !== null && person !== null && owner !== person;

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
      setOwner(person);
    },
    [
      setType, setSearch, setPayeeIds, setAccountIds, setAccountStatus, setInstitutionIds, setAccountTypes,
      setTaxAdvantaged, setCategoryIds, setOwner, person,
    ],
  );
  return [isOthers ? EMPTY_BILLS_FILTERS : filters, setFilters];
}
