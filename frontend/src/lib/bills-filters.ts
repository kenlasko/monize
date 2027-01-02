import { ScheduledTransaction } from '@/types/scheduled-transaction';
import { type CategoryTypeSource, isIncomeCategory } from '@/lib/category-type';
import { nextOccurrenceTransferCredits, occurrenceAccountIds } from '@/lib/scheduled-effective-amount';
import type { ScheduledKind } from '@/lib/scheduled-kind';
import type { OfferedAccount } from '@/lib/account-choice';
import {
  accountMatchesFacets,
  accountStatusFromLink,
  hasAccountFacets,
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
import { SPECIAL_CATEGORY_FILTER_IDS } from '@/lib/categoryUtils';
import type { Category } from '@/types/category';
import { Payee } from '@/types/payee';
import { Account } from '@/types/account';

/** Which kind of schedule the list shows: every one, or one of these kinds. */
export type BillsTypeFilter = 'all' | 'bills' | 'deposits' | 'transfers';

/** What a schedule's next occurrence has to be for each type. */
export const KIND_OF_BILLS_TYPE = {
  bills: 'bill',
  deposits: 'deposit',
  transfers: 'transfer',
} as const satisfies Record<Exclude<BillsTypeFilter, 'all'>, ScheduledKind>;

const isBillsType = (type: string): type is keyof typeof KIND_OF_BILLS_TYPE =>
  Object.hasOwn(KIND_OF_BILLS_TYPE, type);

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
    type: isBillsType(type) ? type : 'all',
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

/**
 * The categories these schedules can be filtered by, the pseudo-ids included,
 * and the ones above each: a tree draws a child only under its parent.
 */
export function scheduledCategoryIds(
  transactions: readonly ScheduledTransaction[],
  categories: readonly Category[],
): ReadonlySet<string> {
  const parentOf = new Map(categories.map(({ id, parentId }) => [id, parentId]));
  const used = new Set<string>(
    SPECIAL_CATEGORY_FILTER_IDS.filter((id) =>
      transactions.some((t) => scheduledTransactionMatchesCategories(t, [id])),
    ),
  );
  const own = transactions.flatMap((t) => [t.categoryId, ...(t.splits ?? []).map((s) => s.categoryId)]);
  own.forEach((id) => {
    let current = id;
    while (current && !used.has(current)) {
      used.add(current);
      current = parentOf.get(current) ?? null;
    }
  });
  return used;
}

/**
 * The accounts a schedule is found under: its own, the one that pays for a
 * scheduled investment, which can be another, and the ones its next occurrence
 * pays into.
 */
function accountsOfSchedule(offered: readonly OfferedAccount[]) {
  const byId = new Map(
    offered.flatMap(({ logical }) => logical.memberIds.map((id) => [id, logical.primary] as const)),
  );
  return (transaction: ScheduledTransaction): string[] =>
    [
      ...occurrenceAccountIds({ transferAccountId: null }, transaction, byId),
      transaction.accountId,
      ...nextOccurrenceTransferCredits(transaction).map(({ destinationId }) => destinationId),
    ];
}

/**
 * The accounts in view, by every id a schedule can name them with: the ticked
 * ones, or every one that matches; `null` for all of them.
 */
function accountIdsInView(
  filters: Omit<BillsFilterState, 'type'>,
  offered: readonly OfferedAccount[],
): ReadonlySet<string> | null {
  const { accountIds } = filters;
  const facets = billsAccountFacets(filters);
  if (accountIds.length === 0 && !hasAccountFacets(facets)) return null;
  const inView = offered.filter(({ logical }) =>
    accountIds.length > 0
      ? logical.memberIds.some((id) => accountIds.includes(id))
      : accountMatchesFacets(logical.primary, facets),
  );
  return new Set([...accountIds, ...inView.flatMap(({ logical }) => logical.memberIds)]);
}

/**
 * Apply the Bills & Deposits filters (name, payee, account, category) to a
 * list of scheduled transactions. Filtering is client-side and immutable. The
 * page applies the type itself: it depends on the occurrence's amount.
 */
export function filterScheduledTransactions(
  transactions: ScheduledTransaction[],
  filters: Omit<BillsFilterState, 'type'>,
  /** Every account, a pair as one. */
  offered: readonly OfferedAccount[],
): ScheduledTransaction[] {
  const name = filters.search.trim().toLowerCase();
  const accountIds = accountIdsInView(filters, offered);
  const accountsOf = accountsOfSchedule(offered);

  return transactions.filter((t) => {
    if (name && !(t.name || '').toLowerCase().includes(name)) {
      return false;
    }

    if (accountIds && !accountsOf(t).some((id) => accountIds.has(id))) return false;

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

/** Each account the filters offer as one row: an investment pair under its own name, by its cash half's id. */
export const billsAccounts = (offered: readonly OfferedAccount[]): Account[] =>
  offered.map(({ id, logical }) => ({ ...logical.primary, id, name: logical.displayName }));

/** The accounts on offer that some schedule is on, by the id they are offered under. */
export function scheduledAccountIds(
  transactions: readonly ScheduledTransaction[],
  offered: readonly OfferedAccount[],
): ReadonlySet<string> {
  const used = new Set(transactions.flatMap(accountsOfSchedule(offered)));
  return new Set(
    offered.filter(({ logical }) => logical.memberIds.some((id) => used.has(id))).map(({ id }) => id),
  );
}

/**
 * The filters with either half of an investment pair as the one account it is.
 * An older version of the page, and a saved filter, may name the brokerage half.
 */
export function withOfferedAccounts(
  state: BillsFilterState,
  offered: readonly OfferedAccount[],
): BillsFilterState {
  const offeredAs = new Map(
    offered.flatMap(({ id, logical }) => logical.memberIds.map((member) => [member, id] as const)),
  );
  const accountIds = [...new Set(state.accountIds.map((id) => offeredAs.get(id) ?? id))];
  return accountIds.every((id, i) => id === state.accountIds[i]) &&
    accountIds.length === state.accountIds.length
    ? state
    : { ...state, accountIds };
}

type CategoryNode = Pick<Category, 'id' | 'parentId'>;

/**
 * The categories the filter lists: the ones schedules use, and one that is
 * chosen though none uses it, under its parents. Where its parent is chosen too
 * it has no row of its own and goes with the parent.
 */
export function listedCategoryIds(
  categories: readonly CategoryNode[],
  scheduled: ReadonlySet<string>,
  chosen: readonly string[],
): ReadonlySet<string> {
  const parentOf = new Map(categories.map(({ id, parentId }) => [id, parentId]));
  const picked = new Set(chosen);
  const listed = new Set(scheduled);
  chosen.forEach((id) => {
    const parent = parentOf.get(id);
    if (parent && picked.has(parent)) return;
    let current: string | null | undefined = id;
    while (current && !listed.has(current)) {
      listed.add(current);
      current = parentOf.get(current);
    }
  });
  return listed;
}

/**
 * The ticked categories with the unlisted ones under them. The list is matched
 * by exact id, so a parent has to bring every category under it, or a bill
 * added later to one of them would be missing from a filter already saved.
 */
export function withUnlistedCategories(
  categories: readonly CategoryNode[],
  listed: ReadonlySet<string>,
  ticked: readonly string[],
): string[] {
  const parentOf = new Map(categories.map(({ id, parentId }) => [id, parentId]));
  const picked = new Set(ticked);
  const goesWithTicked = (id: string) => {
    let current: string | null | undefined = id;
    while (current && !listed.has(current)) current = parentOf.get(current);
    return current != null && picked.has(current);
  };
  return [
    ...ticked,
    ...categories
      .filter(({ id }) => !listed.has(id) && !picked.has(id) && goesWithTicked(id))
      .map(({ id }) => id),
  ];
}
