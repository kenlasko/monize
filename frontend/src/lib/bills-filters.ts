import { ScheduledTransaction } from '@/types/scheduled-transaction';
import { type CategoryTypeSource, isIncomeCategory } from '@/lib/category-type';
import {
  accountMatchesFacets,
  accountStatusFromLink,
  hasAccountFacets,
  registerAccounts,
  type AccountFacets,
  type AccountStatusFilter,
} from '@/lib/account-scope';
import { accountFacetsOf } from '@/lib/applied-transaction-filters';
import {
  filterValues,
  savedList,
  savedParams,
  savedText,
  type SavedFilterValues,
} from '@/lib/saved-filters';
import { toTriState, type TriState } from '@/lib/transaction-filters';
import { Payee } from '@/types/payee';
import { Account } from '@/types/account';

/** Which kind of schedule the list shows: every one, bills only, or deposits only. */
export type BillsTypeFilter = 'all' | 'bills' | 'deposits';

export interface BillsFilterState {
  type: BillsTypeFilter;
  /** Part of the schedule's name. */
  search: string;
  payeeIds: string[];
  accountIds: string[];
  /** With no account ticked, every account that matches these is in view. */
  accountStatus: AccountStatusFilter;
  institutionIds: string[];
  accountTypes: string[];
  taxAdvantaged: TriState;
  categoryIds: string[];
}

const NO_ACCOUNT_FILTERS = {
  accountIds: [],
  accountStatus: '',
  institutionIds: [],
  accountTypes: [],
  taxAdvantaged: '',
} satisfies Partial<BillsFilterState>;

export const EMPTY_BILLS_FILTERS: BillsFilterState = {
  type: 'all',
  search: '',
  payeeIds: [],
  ...NO_ACCOUNT_FILTERS,
  categoryIds: [],
};

/** A filter as the reader sees it: one name, one chip, one section of the panel. */
export type BillsFilterName = 'type' | 'accounts' | 'category' | 'payee';

/** The change that takes each filter off, in the order the panel lists them. */
const WITHOUT: Record<BillsFilterName, Partial<BillsFilterState>> = {
  type: { type: 'all' },
  accounts: NO_ACCOUNT_FILTERS,
  category: { categoryIds: [] },
  payee: { payeeIds: [] },
};

export const withoutBillsFilter = (name: BillsFilterName): Partial<BillsFilterState> =>
  WITHOUT[name];

/** What the accounts have to match. */
export const billsAccountFacets = (state: Omit<BillsFilterState, 'type'>): AccountFacets =>
  accountFacetsOf(state, state.accountStatus);

/** The filters in force. The search is not one: its text stays in its box. */
export function billsFilterNames(state: BillsFilterState): BillsFilterName[] {
  const applies: Record<BillsFilterName, boolean> = {
    type: state.type !== 'all',
    accounts: state.accountIds.length > 0 || hasAccountFacets(billsAccountFacets(state)),
    category: state.categoryIds.length > 0,
    payee: state.payeeIds.length > 0,
  };
  return (Object.keys(WITHOUT) as BillsFilterName[]).filter((name) => applies[name]);
}

export function savedFromBillsFilters(state: BillsFilterState): SavedFilterValues {
  return filterValues({
    type: state.type === 'all' ? undefined : state.type,
    search: state.search.trim(),
    payeeIds: state.payeeIds,
    accountIds: state.accountIds,
    accountStatus: state.accountStatus,
    institutionIds: state.institutionIds,
    accountTypes: state.accountTypes,
    taxAdvantaged: state.taxAdvantaged,
    categoryIds: state.categoryIds,
  });
}

export function billsFiltersFromSaved(values: SavedFilterValues): BillsFilterState {
  const type = savedText(values, 'type');
  return {
    type: type === 'bills' || type === 'deposits' ? type : 'all',
    search: savedText(values, 'search'),
    payeeIds: savedList(values, 'payeeIds'),
    accountIds: savedList(values, 'accountIds'),
    accountStatus: accountStatusFromLink(savedParams(values)) ?? '',
    institutionIds: savedList(values, 'institutionIds'),
    accountTypes: savedList(values, 'accountTypes'),
    taxAdvantaged: toTriState(savedText(values, 'taxAdvantaged')),
    categoryIds: savedList(values, 'categoryIds'),
  };
}

/** Minimal payee shape needed to populate the filter dropdown. */
export type BillsPayeeOption = Pick<Payee, 'id' | 'name'>;

/**
 * Build the distinct list of payees referenced by a set of scheduled
 * transactions, sorted alphabetically. Used to populate the payee filter
 * dropdown without an extra API call.
 */
export function derivePayeesFromScheduledTransactions(
  transactions: ScheduledTransaction[],
): BillsPayeeOption[] {
  const byId = new Map<string, BillsPayeeOption>();
  transactions.forEach((t) => {
    if (!t.payeeId || byId.has(t.payeeId)) return;
    const name = t.payeeName || t.payee?.name || 'Unknown payee';
    byId.set(t.payeeId, { id: t.payeeId, name });
  });
  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Whether a scheduled transaction matches the selected category filters.
 * Mirrors the Transactions category filter semantics (TransactionSearchUtil):
 * real category IDs match the top-level category or any split; the special
 * "uncategorized" pseudo-ID matches records with no category that are neither
 * transfers nor splits; "transfer" matches transfer records; "income" and
 * "expense" match a record whose category, or any split's category, is of
 * that type. The selected conditions are OR-ed together.
 */
function scheduledTransactionMatchesCategories(
  t: ScheduledTransaction,
  selectedCategoryIds: string[],
): boolean {
  const realIds: string[] = [];
  let wantUncategorized = false;
  let wantTransfer = false;
  const wantTypes: boolean[] = [];
  for (const id of selectedCategoryIds) {
    if (id === 'uncategorized') wantUncategorized = true;
    else if (id === 'transfer') wantTransfer = true;
    else if (id === 'income') wantTypes.push(true);
    else if (id === 'expense') wantTypes.push(false);
    else realIds.push(id);
  }

  if (realIds.length > 0) {
    const topMatch = !!t.categoryId && realIds.includes(t.categoryId);
    const splitMatch = (t.splits || []).some(
      (sp) => !!sp.categoryId && realIds.includes(sp.categoryId),
    );
    if (topMatch || splitMatch) return true;
  }
  if (wantTypes.length > 0) {
    const hasWantedType = (c: CategoryTypeSource | null | undefined) =>
      c ? wantTypes.includes(isIncomeCategory(c)) : false;
    if (
      hasWantedType(t.category) ||
      (t.splits || []).some((sp) => hasWantedType(sp.category))
    ) {
      return true;
    }
  }
  if (wantUncategorized && t.categoryId == null && !t.isTransfer && !t.isSplit) {
    return true;
  }
  if (wantTransfer && t.isTransfer) {
    return true;
  }
  return false;
}

/** The accounts in view: the ticked ones, or every one that matches; `null` for all of them. */
function accountIdsInView(
  filters: Omit<BillsFilterState, 'type'>,
  accounts: readonly Account[],
): ReadonlySet<string> | null {
  if (filters.accountIds.length > 0) return new Set(filters.accountIds);
  const facets = billsAccountFacets(filters);
  if (!hasAccountFacets(facets)) return null;
  return new Set(
    accounts.filter((account) => accountMatchesFacets(account, facets)).map((account) => account.id),
  );
}

/**
 * Apply the Bills & Deposits filters (name, payee, account, category) to a
 * list of scheduled transactions. Filtering is client-side and immutable. The
 * page applies the type itself: it depends on the occurrence's amount.
 */
export function filterScheduledTransactions(
  transactions: ScheduledTransaction[],
  filters: Omit<BillsFilterState, 'type'>,
  /** Every account, for the ones that match a rule. */
  accounts: readonly Account[],
): ScheduledTransaction[] {
  const name = filters.search.trim().toLowerCase();
  const accountIds = accountIdsInView(filters, accounts);

  return transactions.filter((t) => {
    if (name && !(t.name || '').toLowerCase().includes(name)) {
      return false;
    }

    if (accountIds && !accountIds.has(t.accountId)) return false;

    if (filters.payeeIds.length > 0) {
      if (!t.payeeId || !filters.payeeIds.includes(t.payeeId)) {
        return false;
      }
    }

    if (
      filters.categoryIds.length > 0 &&
      !scheduledTransactionMatchesCategories(t, filters.categoryIds)
    ) {
      return false;
    }

    return true;
  });
}

/**
 * The subset of accounts that are actually referenced by the given scheduled
 * transactions, sorted alphabetically. Keeps the Accounts filter dropdown
 * scoped to accounts used in Bills & Deposits.
 */
export function deriveAccountsFromScheduledTransactions(
  transactions: ScheduledTransaction[],
  accounts: Account[],
): Account[] {
  const usedIds = new Set(transactions.map((t) => t.accountId));
  // The register's accounts, so an investment account keeps its pair's star.
  return registerAccounts(accounts)
    .filter((a) => usedIds.has(a.id))
    .sort((a, b) => a.name.localeCompare(b.name));
}
