'use client';

import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useAuthStore } from '@/store/authStore';
import { orderAccountsForPicker } from '@/lib/account-utils';
import type { MultiSelectOption } from '@/components/ui/MultiSelect';
import {
  buildCategoryColorMap,
  buildCategoryIconMap,
  buildCategoryLabelMap,
  buildCategoryFilterOptions,
  canonicalizeCategoryFilter,
  isSpecialCategoryFilterId,
  resolveSelectedCategories,
} from '@/lib/categoryUtils';
import {
  accountMatchesFacets,
  accountStatusFromLink,
  registerAccounts,
  type AccountFacets,
  type AccountStatusFilter,
} from '@/lib/account-scope';
import {
  accountFacetsOf,
  appliedFilterNames,
  withoutFilter,
  type TransactionFilterName,
} from '@/lib/applied-transaction-filters';
import {
  ACCOUNT_STATUS_STORAGE_KEY,
  EMPTY_TRANSACTION_FILTERS,
  clearTransactionFilterStorage,
  editedFilters,
  filtersFromParams,
  filtersFromStorage,
  filtersToParams,
  hasTransactionFilterParams,
  isFromSaved,
  matchesNone,
  pageFromParams,
  rememberSavedFilterStatus,
  saveFiltersToStorage,
  savedFilterStatusParams,
  savedRecordLists,
  type TransactionFilterState,
} from '@/lib/transaction-filters';
import { withResolvedDates } from '@/lib/period-filter';
import { useCategoryFilterLabels } from '@/hooks/useCategoryFilterLabels';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { Account } from '@/types/account';
import { Category } from '@/types/category';
import { Institution } from '@/types/institution';
import { Payee } from '@/types/payee';
import { Tag } from '@/types/tag';
import { isUuid } from '@/lib/uuid';
import { useAccountPickerIcon } from '@/components/accounts/shared/AccountPickerIcon';
import { withCategoryIcons } from '@/components/categories/CategoryPickerIcon';
import { payeeOptionIcon } from '@/components/payees/withPayeeIcons';
import { tagOptionIcon } from '@/components/tags/tagOptionIcon';

function savedAccountStatus(): AccountStatusFilter {
  if (typeof window === 'undefined') return '';
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(ACCOUNT_STATUS_STORAGE_KEY) ?? '""');
    return stored === 'active' || stored === 'closed' ? stored : '';
  } catch {
    return '';
  }
}

/**
 * Window event dispatched by the global header search to ask the
 * transactions page (if mounted) to drop existing filters and run a
 * fresh search. Carries `{ term: string }` in `detail`.
 */
export const HEADER_SEARCH_EVENT = 'transactions:applyHeaderSearch';

export interface HeaderSearchEventDetail {
  term: string;
}

/**
 * Run a transaction search from outside the page: the header search and the
 * command palette. Persisted filters are wiped so the hook initializes clean
 * (including `accountStatus`, which is not represented in the URL), and a
 * mounted Transactions page is told to reset and apply the term.
 */
export function navigateToTransactionSearch(
  term: string,
  push: (href: string) => void,
): void {
  clearTransactionFilterStorage();
  const detail: HeaderSearchEventDetail = { term };
  window.dispatchEvent(new CustomEvent(HEADER_SEARCH_EVENT, { detail }));
  push(`/transactions?search=${encodeURIComponent(term)}`);
}

/**
 * Signature of the single-entity deep-link params (the SINGULAR forms only:
 * `accountId`/`categoryId`/`payeeId`). The page's own URL rewrites
 * (`updateUrl`) emit exclusively the plural forms, so a singular param can
 * only come from an external deep link -- a sibling page's row click or an AI
 * chat entity link. Comparing signatures lets the soft-navigation watcher
 * below detect a NEW deep link without re-firing on the page's own rewrites.
 * Returns null when no singular param is present.
 */
function buildEntityParamSignature(
  params: Pick<URLSearchParams, 'get'>,
): string | null {
  const accountId = params.get('accountId');
  const categoryId = params.get('categoryId');
  const payeeId = params.get('payeeId');
  if (!accountId && !categoryId && !payeeId) return null;
  return `a:${accountId ?? ''}|c:${categoryId ?? ''}|p:${payeeId ?? ''}`;
}

/** A Show Accounts choice over the reader's own: a link's, or a saved filter's. */
interface LinkedAccountStatus {
  status: AccountStatusFilter;
  fromSaved: boolean;
}

interface UseTransactionFiltersOptions {
  accounts: Account[];
  institutions: Institution[];
  categories: Category[];
  payees: Payee[];
  tags: Tag[];
  weekStartsOn: 0 | 1 | 2 | 3 | 4 | 5 | 6;
}

/**
 * The state without the ids of records that no longer exist, or the same
 * object when every id does. A list still loading (empty) removes nothing.
 */
function withoutMissing(
  state: TransactionFilterState,
  lists: Omit<UseTransactionFiltersOptions, 'weekStartsOn'>,
  keepLast: ReturnType<typeof savedRecordLists>,
): TransactionFilterState {
  const keep = (
    name: (typeof keepLast)[number],
    records: ReadonlyArray<{ id: string }>,
    special?: (id: string) => boolean,
  ) => {
    const ids = state[name];
    if (ids.length === 0 || records.length === 0) return ids;
    const known = new Set(records.map((record) => record.id));
    const kept = ids.filter((id) => known.has(id) || special?.(id));
    if (kept.length === 0 && keepLast.includes(name)) return ids;
    return kept.length === ids.length ? ids : kept;
  };
  // A report whose accounts match nothing sends the id nobody has: no rows, not all of them.
  const accountIds = matchesNone(state) ? state.accountIds : keep('accountIds', lists.accounts);
  // An account shared with the reader can be with an institution only its owner lists.
  const institutionIds = keep('institutionIds', lists.institutions, (id) =>
    lists.accounts.some((account) => account.institutionId === id),
  );
  const categoryIds = keep('categoryIds', lists.categories, isSpecialCategoryFilterId);
  const payeeIds = keep('payeeIds', lists.payees);
  const tagIds = keep('tagIds', lists.tags);
  return accountIds === state.accountIds &&
    institutionIds === state.institutionIds &&
    categoryIds === state.categoryIds &&
    payeeIds === state.payeeIds &&
    tagIds === state.tagIds
    ? state
    : { ...state, accountIds, institutionIds, categoryIds, payeeIds, tagIds };
}

export function useTransactionFilters({ accounts, institutions, categories, payees, tags, weekStartsOn }: UseTransactionFiltersOptions) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const financialToday = useFinancialToday();
  const isActing = useAuthStore((s) => s.actingAsUserId !== null);

  // Pagination state - initialize from URL
  const [currentPage, setCurrentPage] = useState(() => pageFromParams(searchParams));

  // Every filter but Show Accounts, as one value (`lib/transaction-filters.ts`).
  // The report's scope is read at once, the rest on mount: the saved filters
  // are the browser's, which the server render does not have.
  const [storedFilters, setStoredFilters] = useState<TransactionFilterState>(() => {
    const { reportSide, budgetFloat, sankeyFlow } = filtersFromParams(searchParams);
    return { ...EMPTY_TRANSACTION_FILTERS, reportSide, budgetFloat, sankeyFlow };
  });
  // What every reader sees: a whole category type collapsed to its pseudo-id,
  // so a selection of every category is never sent as an id list, and a named
  // period as the dates it means today, so "This month" saved in November
  // does not list November in December.
  const filterState = useMemo(() => {
    const categoryIds = canonicalizeCategoryFilter(storedFilters.categoryIds, categories);
    return withResolvedDates(
      categoryIds === storedFilters.categoryIds ? storedFilters : { ...storedFilters, categoryIds },
      weekStartsOn,
      financialToday,
    );
  }, [storedFilters, categories, weekStartsOn, financialToday]);

  // Track if this is a filter-triggered change (to reset page to 1)
  const isFilterChange = useRef(false);

  const [filterAccountStatus, applyAccountStatus] = useState<AccountStatusFilter>(savedAccountStatus);
  // The query the filters on screen stand for: written by `updateUrl` and by
  // Back / Forward, never read off the router, which can already hold a popped
  // URL before the popstate handler below has compared it.
  const appliedQueryRef = useRef<string | null>(null);
  // The history entry `updateUrl` asked for and the URL it was asked from. The
  // router lands it a moment later, and until then the window still shows `from`.
  const pendingPushRef = useRef<{ from: string; to: string } | null>(null);
  // The reader's own change is remembered. A link's `accountStatus` is for this
  // visit and must not replace the Show Accounts preference the reader comes
  // back to, so it is held apart and `updateUrl` keeps it in the URL: a reload or
  // a Back into this page then still shows what the link did. A saved filter's
  // is held the same way, and is remembered with the filter it belongs to.
  const linkedAccountStatus = useRef<LinkedAccountStatus | null>(null);
  const applyLinkedAccountStatus = useCallback((linked: LinkedAccountStatus) => {
    linkedAccountStatus.current = linked;
    applyAccountStatus(linked.status);
  }, []);
  /** The Show Accounts a link names, or the reader's own where it names none. */
  const applyAccountStatusFrom = useCallback((params: Pick<URLSearchParams, 'get'>) => {
    const status = accountStatusFromLink(params);
    linkedAccountStatus.current =
      status === null ? null : { status, fromSaved: isFromSaved(params) };
    applyAccountStatus(status ?? savedAccountStatus());
  }, []);
  const setFilterAccountStatus = useCallback((status: AccountStatusFilter) => {
    applyAccountStatus(status);
    setCurrentPage(1);
    localStorage.setItem(ACCOUNT_STATUS_STORAGE_KEY, JSON.stringify(status));
    if (linkedAccountStatus.current === null) return;
    // The reader has overruled the link, so a reload must not bring it back.
    linkedAccountStatus.current = null;
    // Part of a larger change, the URL is written once, with the rest of it.
    if (isFilterChange.current) return;
    const params = new URLSearchParams(window.location.search);
    params.delete('accountStatus');
    const query = params.toString();
    appliedQueryRef.current = query;
    router.replace(query ? `/transactions?${query}` : '/transactions', { scroll: false });
  }, [router]);

  /**
   * Show every account again. A link's or a saved filter's choice comes off for
   * this visit without touching the reader's own; `remembered` keeps "every
   * account" with a saved filter that stays on.
   */
  const clearAccountStatus = useCallback((remembered: boolean) => {
    const linked = linkedAccountStatus.current;
    if (linked === null) {
      if (filterAccountStatus !== '') setFilterAccountStatus('');
      return;
    }
    linkedAccountStatus.current =
      savedAccountStatus() === '' ? null : { status: '', fromSaved: remembered && linked.fromSaved };
    applyAccountStatus('');
  }, [filterAccountStatus, setFilterAccountStatus]);

  const [searchInput, setSearchInput] = useState<string>('');
  const searchDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const [filtersInitialized, setFiltersInitialized] = useState(false);
  // What Clear all removed, for Undo until another filter is set.
  const [clearedFilters, setClearedFilters] = useState<{
    filters: TransactionFilterState;
    accountStatus: AccountStatusFilter;
    /** The link's or the saved filter's choice, where one was in force. */
    linked: LinkedAccountStatus | null;
  } | null>(null);
  // Counts the times something other than the reader's own work on the filters
  // replaced them: a link, a header search, a transfer's other side, Back / Forward.
  const [outsideReplacements, setOutsideReplacements] = useState(0);
  // Transaction id to flash/scroll to after a deep link (e.g. the AI chat's
  // "View transaction" link). Initialized from the URL once on mount.
  const [highlightTransactionId, setHighlightTransactionId] = useState<string | null>(null);

  // Track when we're syncing state from browser back/forward navigation
  const syncingFromPopstateRef = useRef(false);
  // Target transaction ID for navigating to a specific transaction
  const targetTransactionIdRef = useRef<string | null>(null);
  // The `targetTransactionId` deep link already applied, so a soft navigation
  // to the same id (or the mount-time init) is not re-processed. Tracked
  // separately from targetTransactionIdRef because the latter is consumed (set
  // back to null) by each load.
  const appliedTargetRef = useRef<string | null>(null);
  // Same idea for single-entity deep links (`accountId`/`categoryId`/`payeeId`
  // singular params, e.g. an AI chat entity link clicked while this page is
  // already mounted): the signature already applied, so neither the mount-time
  // init nor the page's own URL rewrites re-trigger the watcher.
  const appliedEntityFilterRef = useRef<string | null>(null);
  // Debounce timer for filter-triggered loads
  const filterDebounceRef = useRef<NodeJS.Timeout | null>(null);

  /** Put a whole set of filters in force, the search box and its pending debounce included. */
  const replaceFilters = useCallback((next: TransactionFilterState) => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    setStoredFilters(next);
    setSearchInput(next.search);
  }, []);

  const replaceFromOutside = useCallback((next: TransactionFilterState) => {
    replaceFilters(next);
    setOutsideReplacements((n) => n + 1);
  }, [replaceFilters]);

  /** Change some filters as the reader's own change: a new history entry, from page 1. */
  const patchFilters = useCallback((patch: Partial<TransactionFilterState>) => {
    isFilterChange.current = true;
    setStoredFilters((prev) => editedFilters(prev, { ...prev, ...patch }));
  }, []);

  // One setter per filter. A date set by hand ends a named period.
  const setters = useMemo(() => {
    const set = <K extends keyof TransactionFilterState>(name: K) =>
      (value: TransactionFilterState[K]) =>
        setStoredFilters((prev) =>
          Object.is(prev[name], value) ? prev : editedFilters(prev, { ...prev, [name]: value }));
    const setDate = (name: 'startDate' | 'endDate') => (value: string) =>
      setStoredFilters((prev) => ({
        ...prev,
        [name]: value,
        timePeriod: prev.timePeriod === '' ? '' : 'custom',
      }));
    return {
      setReportSide: set('reportSide'),
      setBudgetFloat: set('budgetFloat'),
      setSankeyFlow: set('sankeyFlow'),
      setFilterAccountIds: set('accountIds'),
      setFilterCategoryIds: set('categoryIds'),
      // Every caller that sets a plain list (a row click, a deep link) means
      // "show these"; `exclude` lists the payees hidden instead.
      setFilterPayeeIds: (ids: string[]) =>
        setStoredFilters((prev) =>
          editedFilters(prev, { ...prev, payeeIds: ids, payeeExclude: false })),
      setFilterPayeeSelection: (ids: string[], exclude: boolean) =>
        setStoredFilters((prev) =>
          editedFilters(prev, { ...prev, payeeIds: ids, payeeExclude: exclude })),
      setFilterTagIds: set('tagIds'),
      setFilterStartDate: setDate('startDate'),
      setFilterEndDate: setDate('endDate'),
      setFilterTimePeriod: set('timePeriod'),
      setFilterSearch: set('search'),
      setFilterAmountFrom: set('amountFrom'),
      setFilterAmountTo: set('amountTo'),
      setFilterStatuses: set('statuses'),
      setFilterOriginalCurrencyCodes: set('originalCurrencyCodes'),
      setFilterTagKey: set('tagKey'),
      setFilterTagKeyOp: set('tagKeyOp'),
      setFilterTagKeyValue: set('tagKeyValue'),
      setFilterHasAttachments: set('hasAttachments'),
    };
  }, []);

  // Update URL when filters or page change
  const updateUrl = useCallback((page: number, push: boolean = false) => {
    const queryString = filtersToParams(filterState, {
      page,
      accountStatus: linkedAccountStatus.current?.status ?? null,
    }).toString();
    appliedQueryRef.current = queryString;
    const newUrl = queryString ? `/transactions?${queryString}` : '/transactions';
    // The page re-syncs on every load and data refresh, mostly to the URL it is
    // already on. That is a server round trip for nothing, and when a full-page
    // navigation cancels it Next falls back to a hard load of this page,
    // aborting the navigation away.
    const current = `${window.location.pathname}${window.location.search}`;
    if (newUrl === current) return;
    // A replace drops a push that has not landed and takes the place of the
    // entry before it, the filters Back should return to (a jump to a row
    // learns its page while its own push is on the way). So until the push
    // lands, a further change is pushed in its stead: still one entry.
    const pending = pendingPushRef.current?.from === current ? pendingPushRef.current : null;
    if (pending?.to === newUrl) return;
    pendingPushRef.current = push || pending ? { from: current, to: newUrl } : null;
    if (pendingPushRef.current) {
      router.push(newUrl, { scroll: false });
    } else {
      router.replace(newUrl, { scroll: false });
    }
  }, [router, filterState]);

  // The push has landed once the window has left the URL it was asked from. Kept
  // any longer, it would answer for a later visit to that URL (the header's
  // Transactions link) and swallow a write that visit needs.
  useEffect(() => {
    const pending = pendingPushRef.current;
    if (pending && pending.from !== `${window.location.pathname}${window.location.search}`) {
      pendingPushRef.current = null;
    }
  }, [searchParams]);

  // Get display info for selected filters
  const categoryFilterLabels = useCategoryFilterLabels();
  const selectedCategories = resolveSelectedCategories(filterState.categoryIds, categories, categoryFilterLabels);

  // An "all except" list may name hundreds of payees out of thousands: one
  // lookup table, not a scan per id.
  const payeesById = useMemo(() => new Map(payees.map(p => [p.id, p])), [payees]);
  const selectedPayees = useMemo(
    () =>
      filterState.payeeIds
        .map(id => payeesById.get(id))
        .filter((p): p is Payee => p !== undefined),
    [filterState.payeeIds, payeesById],
  );

  const selectedAccounts = filterState.accountIds
    .map(id => accounts.find(a => a.id === id))
    .filter((a): a is Account => a !== undefined);

  const selectedTags = filterState.tagIds
    .map(id => tags.find(t => t.id === id))
    .filter((t): t is Tag => t !== undefined);

  // The accounts the Accounts filter offers, and the rows cover while none is
  // ticked: every one the register can show that matches Show Accounts, the
  // institution, the type and the tax treatment.
  const accountFacets = useMemo(
    () => accountFacetsOf(filterState, filterAccountStatus),
    [filterState, filterAccountStatus],
  );
  const filteredAccounts = useMemo(
    () => registerAccounts(accounts).filter((account) => accountMatchesFacets(account, accountFacets)),
    [accounts, accountFacets],
  );

  // Memoize filter option arrays
  const accountIcon = useAccountPickerIcon();
  const tAccountDetail = useTranslations('accountDetail');
  const categoryFilterOptions = useMemo(
    () => withCategoryIcons(buildCategoryFilterOptions(categories, categoryFilterLabels), categories),
    [categories, categoryFilterLabels],
  );

  const categoryColorMap = useMemo(() => buildCategoryColorMap(categories), [categories]);
  const categoryIconMap = useMemo(() => buildCategoryIconMap(categories), [categories]);
  const categoryLabelMap = useMemo(() => buildCategoryLabelMap(categories), [categories]);

  const accountFilterOptions = useMemo(() => {
    // Favourites first, in the user's own arrangement, then the rest A-Z --
    // the order and the "Favourites" / "Other accounts" headings of the
    // account switcher beside this filter. `orderAccountsForPicker` returns
    // new arrays, so `filteredAccounts` (a memo other consumers read) is
    // left in its own order. Headings only when both sections have rows.
    const { favourites, rest } = orderAccountsForPicker(filteredAccounts);
    const sectioned = favourites.length > 0 && rest.length > 0;
    const toOption = (account: Account, group: string): MultiSelectOption => ({
      value: account.id,
      label: account.name,
      icon: accountIcon(account),
      ...(sectioned ? { group } : {}),
    });
    return [
      ...favourites.map(account => toOption(account, tAccountDetail('header.switchFavourites'))),
      ...rest.map(account => toOption(account, tAccountDetail('header.switchOtherAccounts'))),
    ];
  }, [filteredAccounts, accountIcon, tAccountDetail]);

  // Active payees, plus every payee the filter names, so a payee made
  // inactive after it was picked or hidden can still be unticked or shown
  // again. In "all except" mode the list is every payee: Select All means
  // every payee there is, so an inactive one must be there to be left out.
  const { payeeIds: filterPayeeIds, payeeExclude: filterPayeeExclude } = filterState;
  const payeeFilterOptions = useMemo(() => {
    const named = new Set(filterPayeeIds);
    return payees
      .filter(payee => filterPayeeExclude || payee.isActive || named.has(payee.id))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
      .map(payee => ({ value: payee.id, label: payee.name, icon: payeeOptionIcon(payee) }));
  }, [payees, filterPayeeExclude, filterPayeeIds]);

  const tagFilterOptions = useMemo(() => {
    return [...tags]
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
      .map(tag => ({ value: tag.id, label: tag.name, icon: tagOptionIcon(tag) }));
  }, [tags]);

  // Forget a filter's records once they no longer exist. A ticked account that
  // the institution, type or Show Accounts choice leaves out stays ticked: the
  // choices narrow the list, and only the reader unticks an account.
  useEffect(() => {
    if (!filtersInitialized) return;
    // A saved filter whose every record is gone matches nothing rather than
    // everything. Another person's records are never the reader's own saved ones.
    setStoredFilters((prev) => // eslint-disable-line react-hooks/set-state-in-effect -- sync invalid selections after data change
      withoutMissing(
        prev,
        { accounts, institutions, categories, payees, tags },
        isActing ? [] : savedRecordLists(prev),
      ));
  }, [accounts, institutions, categories, payees, tags, filtersInitialized, isActing]);

  const activeFilterNames = useMemo(
    () => appliedFilterNames(filterState, filterAccountStatus),
    [filterState, filterAccountStatus],
  );
  const activeFilterCount = activeFilterNames.length;
  if (clearedFilters && (activeFilterCount > 0 || filterState.search)) setClearedFilters(null);

  // Initialize filters on mount
  /* eslint-disable react-hooks/set-state-in-effect -- mount-time initialization from URL/localStorage */
  useEffect(() => {
    // Any filter in the URL (a report's link) replaces the saved ones entirely.
    // An explicit accountStatus param (e.g. when opening a closed account from
    // the Institutions page) overrides the saved Show Accounts choice.
    const isLink = hasTransactionFilterParams(searchParams);
    replaceFilters(isLink ? filtersFromParams(searchParams) : filtersFromStorage());
    applyAccountStatusFrom(isLink ? searchParams : savedFilterStatusParams());
    // Deep link to a specific transaction (e.g. the AI chat "View transaction"
    // link). The backend resolves which page contains it; we flash/scroll to it
    // once it renders. A bogus value is ignored so the list still loads.
    const targetId = searchParams.get('targetTransactionId');
    if (targetId && isUuid(targetId)) {
      targetTransactionIdRef.current = targetId;
      setHighlightTransactionId(targetId);
      appliedTargetRef.current = targetId;
    }
    // Singular entity params in the mount URL were just applied above (along
    // with any co-present params like dates or search). Seed the applied
    // signature so the soft-navigation watcher below does not re-apply them
    // and wipe those co-applied filters.
    appliedEntityFilterRef.current = buildEntityParamSignature(searchParams);
    setFiltersInitialized(true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /* eslint-enable react-hooks/set-state-in-effect */

  // Honour a `targetTransactionId` deep link that arrives while this page is
  // already mounted -- e.g. the AI chat bubble's "View transaction" link
  // clicked without navigating away. A soft navigation only rewrites the query
  // string; the mount-time init effect above does not re-run, so the highlight
  // never fired. Watch the param here and apply it the same way a fresh page
  // load does: drop the existing filters (so the target is not hidden by them),
  // then flash/scroll to the row. The deferred load reads targetTransactionIdRef
  // and lets the backend resolve which page the row is on.
  useEffect(() => {
    if (!filtersInitialized) return;
    const targetId = searchParams.get('targetTransactionId');
    if (!targetId || !isUuid(targetId)) {
      // The param has been consumed/stripped (or was never a valid deep link),
      // so allow a future identical link to re-trigger -- e.g. clicking the
      // same "View transaction" link again to jump back to the row.
      appliedTargetRef.current = null;
      return;
    }
    if (targetId === appliedTargetRef.current) return;
    appliedTargetRef.current = targetId;
    // Resolve the target's page from the backend rather than resetting to 1.
    isFilterChange.current = false;
    // Show Accounts is what the link names, else the reader's own choice, as on
    // a fresh page load: an earlier link's or saved filter's goes with the
    // filters it came with, or it would hide the row the link points at.
    applyAccountStatusFrom(searchParams);
    replaceFromOutside(EMPTY_TRANSACTION_FILTERS);
    targetTransactionIdRef.current = targetId;
    setHighlightTransactionId(targetId);
  }, [searchParams, filtersInitialized, applyAccountStatusFrom, replaceFromOutside]);

  // Honour a single-entity deep link (`?accountId=`/`?categoryId=`/`?payeeId=`,
  // singular) that arrives while this page is already mounted -- e.g. an AI
  // chat entity link clicked from the chat bubble without navigating away.
  // Mirrors the targetTransactionId watcher above: the mount-time init effect
  // does not re-run on a soft navigation, so without this the query string
  // would change but the filters would not. The page's own URL rewrites only
  // emit plural params, so a singular param is always an external deep link.
  // `isFilterChange` is deliberately left false: the link click already pushed
  // a history entry, and a replace-rewrite to the plural form keeps Back
  // returning to the pre-click page instead of looping on the singular URL.
  /* eslint-disable react-hooks/set-state-in-effect -- apply deep link from URL */
  useEffect(() => {
    if (!filtersInitialized) return;
    // Never fight the targetTransactionId watcher over one URL change.
    const targetId = searchParams.get('targetTransactionId');
    if (targetId && isUuid(targetId)) return;
    const signature = buildEntityParamSignature(searchParams);
    if (!signature) {
      // Params consumed (rewritten to plural) or never present: allow the
      // same link to re-trigger later, e.g. clicking it a second time.
      appliedEntityFilterRef.current = null;
      return;
    }
    if (signature === appliedEntityFilterRef.current) return;
    appliedEntityFilterRef.current = signature;

    const accountId = searchParams.get('accountId');
    const categoryId = searchParams.get('categoryId');
    const payeeId = searchParams.get('payeeId');
    const entity = accountId
      ? { kind: 'account' as const, id: accountId }
      : categoryId
        ? { kind: 'category' as const, id: categoryId }
        : { kind: 'payee' as const, id: payeeId as string };
    // A malformed id is ignored rather than applied, matching the
    // targetTransactionId handling (special category pseudo-ids excepted).
    const isSpecialCategory =
      entity.kind === 'category' && isSpecialCategoryFilterId(entity.id);
    if (!isSpecialCategory && !isUuid(entity.id)) return;

    replaceFromOutside({
      ...EMPTY_TRANSACTION_FILTERS,
      accountIds: entity.kind === 'account' ? [entity.id] : [],
      categoryIds: entity.kind === 'category' ? [entity.id] : [],
      payeeIds: entity.kind === 'payee' ? [entity.id] : [],
    });
    // Deep links to accounts carry `accountStatus` (e.g. `all`) so a closed
    // account is not pruned by the stored Show Accounts toggle; apply it the
    // same way the mount-time init does. Absent the param, the reader's own
    // choice applies (same rationale as the targetTransactionId watcher).
    applyAccountStatusFrom(searchParams);
    setCurrentPage(1);
  }, [searchParams, filtersInitialized, applyAccountStatusFrom, replaceFromOutside]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Save the filters for the next visit
  useEffect(() => {
    if (!filtersInitialized) return;
    saveFiltersToStorage(filterState);
    // With every filter off there is no saved filter left for it to belong to.
    const linked = linkedAccountStatus.current;
    const filtered = activeFilterCount > 0 || filterState.search !== '';
    rememberSavedFilterStatus(linked?.fromSaved && filtered ? linked.status : null);
  }, [filterState, filterAccountStatus, activeFilterCount, filtersInitialized]);

  // Helper to update array filter and mark as filter change
  const handleArrayFilterChange = useCallback(<T,>(setter: (value: T) => void, value: T) => {
    isFilterChange.current = true;
    setter(value);
  }, []);

  // Helper to update string filter and mark as filter change
  const handleFilterChange = useCallback((setter: (value: string) => void, value: string) => {
    isFilterChange.current = true;
    setter(value);
  }, []);

  // Debounced search handler
  const { setFilterSearch } = setters;
  const handleSearchChange = useCallback((value: string) => {
    setSearchInput(value);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => {
      searchDebounceRef.current = null;
      // Back to the search in force is no change, and nothing would reload to
      // take the mark off: the next page click would then go to page 1.
      if (value === storedFilters.search) return;
      isFilterChange.current = true;
      setFilterSearch(value);
    }, 300);
  }, [setFilterSearch, storedFilters.search]);

  // Cleanup debounce timers on unmount
  useEffect(() => {
    const searchRef = searchDebounceRef;
    const filterRef = filterDebounceRef;
    return () => {
      if (searchRef.current) clearTimeout(searchRef.current);
      if (filterRef.current) clearTimeout(filterRef.current);
    };
  }, []);

  // Apply a fresh search dispatched from the global header search box.
  // Drops every other filter (including the account-status toggle) so
  // the user lands on a clean Transactions view filtered only by their
  // typed term.
  useEffect(() => {
    const handleHeaderSearch = (event: Event) => {
      const detail = (event as CustomEvent<HeaderSearchEventDetail>).detail;
      isFilterChange.current = true;
      setFilterAccountStatus('');
      replaceFromOutside({ ...EMPTY_TRANSACTION_FILTERS, search: (detail?.term ?? '').trim() });
      setCurrentPage(1);
    };
    window.addEventListener(HEADER_SEARCH_EVENT, handleHeaderSearch);
    return () => window.removeEventListener(HEADER_SEARCH_EVENT, handleHeaderSearch);
  }, [setFilterAccountStatus, replaceFromOutside]);

  // Re-sync filter state when browser back/forward is pressed
  useEffect(() => {
    const handlePopstate = () => {
      const params = new URLSearchParams(window.location.search);
      // A dialog closing leaves its own history entry, which carries the same
      // query. Nothing about the filters changed, so nothing is reloaded. The
      // comparison is with the query the filters stand for, not the router's:
      // in a browser React can commit the popped URL before this listener
      // runs, and comparing with that reads every Back as "no change".
      if (params.toString() === appliedQueryRef.current) return;
      appliedQueryRef.current = params.toString();
      pendingPushRef.current = null;
      syncingFromPopstateRef.current = true;
      replaceFromOutside(filtersFromParams(params));
      // The entry's own link, or the saved preference where it has none.
      applyAccountStatusFrom(params);
      setCurrentPage(pageFromParams(params));
    };

    window.addEventListener('popstate', handlePopstate);
    return () => window.removeEventListener('popstate', handlePopstate);
  }, [applyAccountStatusFrom, replaceFromOutside]);

  // A click on a value in a row sets that one filter and keeps the others.
  const handleCategoryClick = useCallback((categoryId: string) => {
    patchFilters({ categoryIds: [categoryId] });
  }, [patchFilters]);

  const handleDateFilterClick = useCallback((date: string) => {
    patchFilters({ startDate: date, endDate: date, timePeriod: 'custom' });
  }, [patchFilters]);

  const handleAccountFilterClick = useCallback((accountId: string) => {
    patchFilters({ accountIds: [accountId] });
  }, [patchFilters]);

  const handlePayeeFilterClick = useCallback((payeeId: string) => {
    patchFilters({ payeeIds: [payeeId], payeeExclude: false });
  }, [patchFilters]);

  const handleTagFilterClick = useCallback((tagId: string) => {
    patchFilters({ tagIds: [tagId] });
  }, [patchFilters]);

  // Go to a transfer's other side: that account's register, on the page that
  // holds the row, which flashes and scrolls into view as a deep link's does.
  // The other filters go, as they do for a deep link: the two sides can differ
  // in date, category, payee or status, so any one left on can hide the row.
  // It is the reader's own change, so Back returns to the filters they had.
  const handleTransferClick = useCallback((linkedAccountId: string, linkedTransactionId: string) => {
    isFilterChange.current = true;
    targetTransactionIdRef.current = linkedTransactionId;
    setHighlightTransactionId(linkedTransactionId);
    replaceFromOutside({ ...EMPTY_TRANSACTION_FILTERS, accountIds: [linkedAccountId] });
  }, [replaceFromOutside]);

  // Clears what the chips and the search box show, Show Accounts included
  // (the reader's own choice, unless a link's or a saved filter's is over it),
  // and keeps it for Undo.
  const clearFilters = useCallback(() => {
    isFilterChange.current = true;
    setClearedFilters({
      filters: storedFilters,
      accountStatus: filterAccountStatus,
      linked: linkedAccountStatus.current,
    });
    setCurrentPage(1);
    replaceFilters(EMPTY_TRANSACTION_FILTERS);
    clearAccountStatus(false);
  }, [storedFilters, filterAccountStatus, replaceFilters, clearAccountStatus]);

  const putInForce = useCallback((next: TransactionFilterState) => {
    isFilterChange.current = true;
    setClearedFilters(null);
    setCurrentPage(1);
    replaceFilters(next);
  }, [replaceFilters]);

  /**
   * Put a whole set of filters in force in place of the ones on now: a saved
   * filter. Its Show Accounts is the filter's, not the reader's preference, so
   * it goes in the URL as a link's does: Back and a copied link then show it.
   */
  const applyFilterSet = useCallback(
    (next: TransactionFilterState, accountStatus: AccountStatusFilter) => {
      putInForce(next);
      applyLinkedAccountStatus({ status: accountStatus, fromSaved: true });
    },
    [putInForce, applyLinkedAccountStatus],
  );

  /**
   * Put a saved account filter in force in place of the account filters on now;
   * the page's other filters stay. Its Show Accounts is the filter's own, and
   * its records count once they are gone, as a saved set's do. `matches` are
   * the accounts it covers now.
   */
  const applyAccountFilter = useCallback(
    ({ facets }: { facets?: AccountFacets }, matches: string[]) => {
      isFilterChange.current = true;
      setStoredFilters((prev) => ({
        ...prev,
        accountIds: facets ? [] : matches,
        institutionIds: [...(facets?.institutionIds ?? [])],
        accountTypes: [...(facets?.accountTypes ?? [])],
        taxAdvantaged: facets?.taxAdvantaged ?? '',
        fromSaved: prev.fromSaved === true ? true : 'accounts',
        // A Sankey node lists only its report's accounts: another one shows nothing.
        ...(prev.sankeyFlow &&
          !matches.every((id) => prev.sankeyFlow?.accountIds.includes(id)) && { sankeyFlow: undefined }),
      }));
      applyLinkedAccountStatus({ status: facets?.status ?? '', fromSaved: true });
    },
    [applyLinkedAccountStatus],
  );

  /** Take a saved account filter off again: the reader's own Show Accounts comes back with it. */
  const removeAccountFilter = useCallback(() => {
    patchFilters(withoutFilter('accounts'));
    linkedAccountStatus.current = null;
    applyAccountStatus(savedAccountStatus());
  }, [patchFilters]);

  const undoClearFilters = useCallback(() => {
    if (!clearedFilters) return;
    const { filters, accountStatus, linked } = clearedFilters;
    putInForce(filters);
    // A link's choice comes back as the link's, over the reader's own.
    if (linked !== null) applyLinkedAccountStatus(linked);
    else if (accountStatus !== filterAccountStatus) setFilterAccountStatus(accountStatus);
  }, [clearedFilters, putInForce, filterAccountStatus, setFilterAccountStatus, applyLinkedAccountStatus]);

  /** Take one filter off: what the × on its chip does. */
  const removeFilter = useCallback((name: TransactionFilterName) => {
    patchFilters(withoutFilter(name));
    // "Every account" stays with the rest of a saved filter, not with the reader's own ones.
    if (name === 'accounts') clearAccountStatus(filterState.fromSaved === true);
  }, [patchFilters, clearAccountStatus, filterState.fromSaved]);

  /** Search the rows now rather than when the debounce runs out. */
  const submitSearch = useCallback(() => {
    if (!searchDebounceRef.current) return;
    clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = null;
    patchFilters({ search: searchInput });
  }, [patchFilters, searchInput]);

  /** Apply the filter the typed text turned out to name, in place of searching for it. */
  const applyTypedFilter = useCallback((patch: Partial<TransactionFilterState>) => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    setSearchInput('');
    patchFilters({ ...patch, search: '' });
  }, [patchFilters]);

  const goToPage = useCallback((page: number) => {
    setCurrentPage(page);
  }, []);

  return {
    // Pagination
    currentPage, setCurrentPage,

    // Filter state: the whole value, and each filter by name
    filterState,
    reportSide: filterState.reportSide,
    budgetFloat: filterState.budgetFloat,
    sankeyFlow: filterState.sankeyFlow,
    filterAccountIds: filterState.accountIds,
    filterAccountStatus, setFilterAccountStatus,
    filterCategoryIds: filterState.categoryIds,
    filterPayeeIds,
    filterPayeeExclude,
    filterStartDate: filterState.startDate,
    filterEndDate: filterState.endDate,
    filterSearch: filterState.search,
    searchInput,
    filterTimePeriod: filterState.timePeriod,
    filterAmountFrom: filterState.amountFrom,
    filterAmountTo: filterState.amountTo,
    filterTagIds: filterState.tagIds,
    filterStatuses: filterState.statuses,
    filterOriginalCurrencyCodes: filterState.originalCurrencyCodes,
    filterTagKey: filterState.tagKey,
    filterTagKeyOp: filterState.tagKeyOp,
    filterTagKeyValue: filterState.tagKeyValue,
    filterHasAttachments: filterState.hasAttachments,
    ...setters,
    filtersInitialized,
    activeFilterNames,
    activeFilterCount,
    highlightTransactionId, setHighlightTransactionId,

    // Derived filter data
    accountFacets,
    filteredAccounts,
    selectedAccounts,
    selectedCategories,
    selectedPayees,
    selectedTags,

    // Filter options
    accountFilterOptions,
    categoryFilterOptions,
    payeeFilterOptions,
    tagFilterOptions,
    categoryColorMap,
    categoryIconMap,
    categoryLabelMap,

    // Filter handlers
    patchFilters,
    removeFilter,
    submitSearch,
    applyTypedFilter,
    handleArrayFilterChange,
    handleFilterChange,
    handleSearchChange,
    handleCategoryClick,
    handleDateFilterClick,
    handleAccountFilterClick,
    handlePayeeFilterClick,
    handleTagFilterClick,
    handleTransferClick,
    clearFilters,
    canUndoClear: clearedFilters !== null,
    undoClearFilters,
    applyFilterSet,
    applyAccountFilter,
    removeAccountFilter,
    outsideReplacements,
    goToPage,

    // URL sync internals (needed by the page component)
    updateUrl,
    isFilterChange,
    syncingFromPopstateRef,
    filterDebounceRef,
    targetTransactionIdRef,
  };
}

/** Everything the Transactions filter bar and panel read. */
export type TransactionFilters = ReturnType<typeof useTransactionFilters>;
