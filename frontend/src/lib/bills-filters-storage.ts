import type { BillsFilterState } from '@/lib/bills-filters';

/**
 * Where Bills & Deposits remembers its filters. Read and written by
 * `useBillsFilters`; dropped on a delegate context switch
 * (`clearIdentityScopedLocalStorage`), because they hold one person's search
 * text and the ids of their payees, accounts, institutions and categories, and
 * kept per user across sign-ins (`adoptUserLocalStorage`).
 */
export const BILLS_FILTER_KEYS = {
  type: 'monize-bills-filter-type',
  search: 'monize-bills-name-search',
  payeeIds: 'monize-bills-payee-ids',
  accountIds: 'monize-bills-account-ids',
  accountStatus: 'monize-bills-account-status',
  institutionIds: 'monize-bills-institution-ids',
  accountTypes: 'monize-bills-account-types',
  taxAdvantaged: 'monize-bills-tax-advantaged',
  categoryIds: 'monize-bills-category-ids',
} as const satisfies Record<keyof BillsFilterState, string>;
