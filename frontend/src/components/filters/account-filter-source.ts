import type { AccountFilterOption } from '@/hooks/useAccountFilterOptions';
import type { AccountFacets, AccountStatusFilter } from '@/lib/account-scope';
import type { AccountRuleState, TransactionFilterState } from '@/lib/transaction-filters';
import type { Account } from '@/types/account';

/** The account filters of a page: the accounts ticked, and what narrows them. */
export type AccountFilterState = AccountRuleState & Pick<TransactionFilterState, 'accountIds'>;

/**
 * What the account section of a filter panel reads and changes, whichever page
 * keeps the filters. `useTransactionFilters` answers it as it is.
 */
export interface AccountFilterSource {
  filterState: AccountFilterState & Partial<Pick<TransactionFilterState, 'fromSaved'>>;
  accountFacets: AccountFacets;
  /** The accounts the facets leave, and the same ones as choices. */
  filteredAccounts: Account[];
  accountFilterOptions: AccountFilterOption[];
  filterAccountStatus: AccountStatusFilter;
  setFilterAccountStatus: (status: AccountStatusFilter) => void;
  /**
   * Show Accounts is one of the page's own filters. Without it, it is the
   * reader's lasting setting, on without anybody having put a filter on.
   */
  statusIsFilter?: boolean;
  patchFilters: (patch: Partial<AccountFilterState>) => void;
  applyAccountFilter: (content: { facets?: AccountFacets }, matches: string[]) => void;
  removeAccountFilter: () => void;
}
