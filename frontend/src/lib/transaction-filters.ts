import { budgetFloatParams, type BudgetFloatFilter } from '@/lib/budget-float-filter';
import {
  sankeyFlowFromLink,
  sankeyFlowParams,
  type SankeyFlowFilter,
} from '@/lib/sankey-flow-filter';
import { MONEY_SCALE } from '@/lib/format';
import { formatNumberForEdit } from '@/lib/number-parse';
import { payeeSelectionParams } from '@/lib/payee-selection';
import { readPeriod } from '@/lib/period-filter';
import { NO_ACCOUNT_ID } from '@/lib/no-account';
import { sharesRecord } from '@/lib/saved-filters';
import { isUuid } from '@/lib/uuid';
import type { IncomeExpenseSide } from '@/lib/transactions';
import { TransactionStatus, type AmountDirection, type TagKeyOp } from '@/types/transaction';

/**
 * The Transactions page's filters as one value, and the one place each of them
 * is read from a link, saved, written to the URL, sent to the server and
 * cleared. A filter added here reaches all of them; a filter listed by hand in
 * each is how one came to have no chip, survive Clear or drop out of a link.
 */
export interface TransactionFilterState {
  accountIds: string[];
  /** Narrow the accounts on offer, and the rows while no account is ticked. */
  institutionIds: string[];
  accountTypes: string[];
  taxAdvantaged: TriState;
  categoryIds: string[];
  payeeIds: string[];
  /** `payeeIds` are the payees hidden ("every payee but these"). */
  payeeExclude: boolean;
  tagIds: string[];
  /** A named period is resolved against today on every read; the dates below are then ignored. */
  timePeriod: string;
  startDate: string;
  endDate: string;
  search: string;
  amountFrom: string;
  amountTo: string;
  amountDirection: AmountDirectionFilter;
  statuses: TransactionStatus[];
  originalCurrencyCodes: string[];
  tagKey: string;
  tagKeyOp: TagKeyOp;
  tagKeyValue: string;
  hasAttachments: TriState;
  /**
   * These came from a saved filter, so an id whose record is gone still counts:
   * without it the filter would list more than the reader saved it for.
   * `accounts` is a saved account filter, beside other filters of the reader's own.
   */
  fromSaved: boolean | 'accounts';
  /** What a report's drill-down narrows to; set by a link only. */
  reportSide?: IncomeExpenseSide;
  budgetFloat?: BudgetFloatFilter;
  sankeyFlow?: SankeyFlowFilter;
}

/** '' is no condition. */
export type TriState = '' | 'yes' | 'no';

/**
 * How the amount range reads. `signed` is a link or a saved filter from before
 * the direction existed whose range crosses zero, so no direction says the
 * same thing: it keeps comparing signed amounts until the reader edits it.
 */
export type AmountDirectionFilter = AmountDirection | 'signed';

export const EMPTY_TRANSACTION_FILTERS: TransactionFilterState = {
  accountIds: [],
  institutionIds: [],
  accountTypes: [],
  taxAdvantaged: '',
  categoryIds: [],
  payeeIds: [],
  payeeExclude: false,
  tagIds: [],
  timePeriod: '',
  startDate: '',
  endDate: '',
  search: '',
  amountFrom: '',
  amountTo: '',
  amountDirection: 'any',
  statuses: [],
  originalCurrencyCodes: [],
  tagKey: '',
  tagKeyOp: 'hasValue',
  tagKeyValue: '',
  hasAttachments: '',
  fromSaved: false,
};

/** The filters that name records, which can be deleted. */
const RECORD_LISTS = ['accountIds', 'institutionIds', 'categoryIds', 'payeeIds', 'tagIds'] as const;
type RecordList = (typeof RECORD_LISTS)[number];
const ACCOUNT_RECORD_LISTS: readonly RecordList[] = ['accountIds', 'institutionIds'];

/** The lists a saved filter put there, whose ids stay when their records are gone. */
export const savedRecordLists = ({ fromSaved }: TransactionFilterState): readonly RecordList[] =>
  fromSaved === 'accounts' ? ACCOUNT_RECORD_LISTS : fromSaved ? RECORD_LISTS : [];

const toFromSaved = (value: string | null, all: string): TransactionFilterState['fromSaved'] =>
  value === 'accounts' ? value : value === all;

/** What the accounts have to match, less Show Accounts, which each page keeps its own way. */
export type AccountRuleState = Pick<
  TransactionFilterState,
  'institutionIds' | 'accountTypes' | 'taxAdvantaged'
>;

/** Whether the accounts are none at all, as a report whose account filter matches nothing says it. */
export const matchesNone = ({ accountIds }: Pick<TransactionFilterState, 'accountIds'>): boolean =>
  accountIds.length === 1 && accountIds[0] === NO_ACCOUNT_ID;

/** Whether a link says its filters, or its account filters, came from a saved one. */
export const isFromSaved = (params: Pick<URLSearchParams, 'get'>): boolean =>
  toFromSaved(params.get(FROM_SAVED_PARAM), 'yes') !== false;

/** The filters after the reader's own change: no longer a saved one's once none of its records is left. */
export function editedFilters(
  before: TransactionFilterState,
  after: TransactionFilterState,
): TransactionFilterState {
  return after.fromSaved && !sharesRecord(before, after, savedRecordLists(after))
    ? { ...after, fromSaved: false }
    : after;
}

type ReadParams = Pick<URLSearchParams, 'get' | 'has'>;

const STORAGE_PREFIX = 'transactions.filter.';

/** LocalStorage keys, one per saved filter. A report's scope is never saved. */
const STORAGE_KEYS = {
  accountIds: `${STORAGE_PREFIX}accountIds`,
  institutionIds: `${STORAGE_PREFIX}institutionIds`,
  accountTypes: `${STORAGE_PREFIX}accountTypes`,
  taxAdvantaged: `${STORAGE_PREFIX}taxAdvantaged`,
  categoryIds: `${STORAGE_PREFIX}categoryIds`,
  payeeIds: `${STORAGE_PREFIX}payeeIds`,
  /** '1' when `payeeIds` holds the payees HIDDEN ("every payee but these"). */
  payeeExclude: `${STORAGE_PREFIX}payeeExclude`,
  tagIds: `${STORAGE_PREFIX}tagIds`,
  timePeriod: `${STORAGE_PREFIX}timePeriod`,
  startDate: `${STORAGE_PREFIX}startDate`,
  endDate: `${STORAGE_PREFIX}endDate`,
  search: `${STORAGE_PREFIX}search`,
  amountFrom: `${STORAGE_PREFIX}amountFrom`,
  amountTo: `${STORAGE_PREFIX}amountTo`,
  amountDirection: `${STORAGE_PREFIX}amountDirection`,
  statuses: `${STORAGE_PREFIX}statuses`,
  originalCurrencyCodes: `${STORAGE_PREFIX}originalCurrencyCodes`,
  tagKey: `${STORAGE_PREFIX}tagKey`,
  tagKeyOp: `${STORAGE_PREFIX}tagKeyOp`,
  tagKeyValue: `${STORAGE_PREFIX}tagKeyValue`,
  hasAttachments: `${STORAGE_PREFIX}hasAttachments`,
  fromSaved: `${STORAGE_PREFIX}fromSaved`,
} as const satisfies Partial<Record<keyof TransactionFilterState, string>>;

/** Marks a link whose filters came from a saved filter (`fromSaved`). */
export const FROM_SAVED_PARAM = 'fromSaved';

/** The Show Accounts choice, a preference kept apart from the filters above. */
export const ACCOUNT_STATUS_STORAGE_KEY = `${STORAGE_PREFIX}accountStatus`;

/**
 * The Show Accounts of the saved filter left on, as a link spells it. The next
 * visit finds the filter whole, and the reader's own choice is still theirs.
 */
const SAVED_FILTER_STATUS_KEY = `${STORAGE_PREFIX}savedFilterStatus`;

/**
 * Every parameter that makes a URL a filtered link. Any one of them replaces
 * the reader's saved filters for the visit.
 */
const FILTER_PARAMS = [
  'accountId', 'accountIds', 'accountStatus', 'institutionIds', 'accountTypes', 'taxAdvantaged',
  'categoryId', 'categoryIds', 'categoryType', 'reportSide', 'floatBudgetId', 'flowNode',
  'payeeId', 'payeeIds', 'excludePayeeIds', 'timePeriod', 'startDate', 'endDate', 'search',
  'amountFrom', 'amountTo', 'amountDirection', 'tagIds', 'statuses', 'originalCurrencyCodes',
  'tagKey', 'hasAttachments', 'targetTransactionId',
] as const;

export function hasTransactionFilterParams(params: ReadParams): boolean {
  return FILTER_PARAMS.some((name) => params.has(name));
}

const TAG_KEY_OPS = new Set<string>(['hasValue', 'noValue', 'contains', 'notContains']);
const STATUSES = new Set<string>(Object.values(TransactionStatus));
const DIRECTIONS = new Set<string>(['any', 'in', 'out']);

const toTagKeyOp = (value: string | null): TagKeyOp =>
  value !== null && TAG_KEY_OPS.has(value) ? (value as TagKeyOp) : 'hasValue';
export const toTriState = (value: string | null): TriState =>
  value === 'yes' || value === 'no' ? value : '';
const toStatuses = (values: string[]): TransactionStatus[] =>
  values.filter((v): v is TransactionStatus => STATUSES.has(v));
const splitList = (value: string | null): string[] =>
  value ? value.split(',').map((s) => s.trim()).filter(Boolean) : [];

function reportSideFromLink(params: ReadParams): IncomeExpenseSide | undefined {
  const side = params.get('reportSide');
  return side === 'income' || side === 'expense' ? side : undefined;
}

/**
 * The float filter a link carries (Where the Float Went, issue #2922):
 * `floatBudgetId` names the budget, `floatCategoryId` one row of its
 * breakdown. A malformed value drops the whole filter rather than widening a
 * row to the whole float, and a report bar's link keeps its own scope: the
 * two never combine (a bulk command honours one line restriction).
 */
function budgetFloatFromLink(params: ReadParams): BudgetFloatFilter | undefined {
  if (reportSideFromLink(params)) return undefined;
  const budgetId = params.get('floatBudgetId');
  if (!budgetId || !isUuid(budgetId)) return undefined;
  const categoryId = params.get('floatCategoryId');
  if (categoryId === null || categoryId === '') return { budgetId };
  return categoryId === 'uncategorized' || isUuid(categoryId)
    ? { budgetId, categoryId }
    : undefined;
}

type AmountRange = Pick<TransactionFilterState, 'amountFrom' | 'amountTo' | 'amountDirection'>;

/**
 * An amount as the filter keeps it: the number's own shortest digits. Only one
 * `String` cannot write plainly (5e-7) goes through a fixed scale, which would
 * turn 99,999,999.99 into 99999999.98999999 and leave that very amount out.
 */
export const amountFilterText = (value: number | undefined): string => {
  const plain = String(value ?? '');
  return /^-?\d+(\.\d{1,8})?$/.test(plain)
    ? plain
    : formatNumberForEdit(value, MONEY_SCALE, { group: ',', decimal: '.' }, true);
};

/** Whether the range ends before it starts, so that no amount is in it. */
export const isReversedAmountRange = ({
  amountFrom,
  amountTo,
}: Pick<TransactionFilterState, 'amountFrom' | 'amountTo'>): boolean =>
  amountFrom !== '' && amountTo !== '' && Number(amountFrom) > Number(amountTo);

/**
 * A signed range as an unsigned one with a direction, where one says exactly
 * the same thing: -30 to -20 is money out between 20 and 30, and "from 0.01"
 * is money in. A range that reaches or crosses zero has no such form and stays
 * signed, so an old link never lists different rows than it did.
 */
export function amountRangeFromSigned(from: string, to: string): AmountRange {
  if (from === '' && to === '') return { amountFrom: '', amountTo: '', amountDirection: 'any' };
  const low = from === '' ? null : Number(from);
  const high = to === '' ? null : Number(to);
  if (low !== null && low > 0) return { amountFrom: from, amountTo: to, amountDirection: 'in' };
  if (high !== null && high < 0) {
    return {
      amountFrom: String(-high),
      amountTo: low === null ? '' : String(-low),
      amountDirection: 'out',
    };
  }
  return { amountFrom: from, amountTo: to, amountDirection: 'signed' };
}

/**
 * A signed range as sizes, once the reader picks a direction for it: the half
 * of the range on that side of zero. -100 to 0 is money out up to 100. "Either"
 * keeps every row the range had, so it reaches as far as the longer side.
 */
export function sizesFromSigned(
  from: string,
  to: string,
  direction: AmountDirection,
): Pick<TransactionFilterState, 'amountFrom' | 'amountTo'> {
  const low = from === '' ? -Infinity : Number(from);
  const high = to === '' ? Infinity : Number(to);
  const size = (value: number) => (value > 0 && Number.isFinite(value) ? String(value) : '');
  if (direction === 'out') return { amountFrom: size(-high), amountTo: size(-low) };
  if (direction === 'in') return { amountFrom: size(low), amountTo: size(high) };
  return { amountFrom: size(Math.max(low, -high)), amountTo: size(Math.max(-low, high)) };
}

function readAmount(from: string, to: string, direction: string | null): AmountRange {
  return direction !== null && DIRECTIONS.has(direction)
    ? { amountFrom: from, amountTo: to, amountDirection: direction as AmountDirection }
    : amountRangeFromSigned(from, to);
}

/** The page a URL names; page 1 for anything that is not a page. */
export function pageFromParams(params: Pick<URLSearchParams, 'get'>): number {
  const page = Number(params.get('page'));
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

/** The filters a URL carries, singular deep-link forms included. */
export function filtersFromParams(params: ReadParams): TransactionFilterState {
  const text = (name: string) => params.get(name) ?? '';
  const list = (plural: string, singular?: string) =>
    splitList(params.get(plural) || (singular ? params.get(singular) : null));
  const categoryType = params.get('categoryType');
  const excluded = params.get('excludePayeeIds');
  return {
    accountIds: list('accountIds', 'accountId'),
    institutionIds: list('institutionIds'),
    accountTypes: list('accountTypes'),
    taxAdvantaged: toTriState(params.get('taxAdvantaged')),
    // A type deep link is the pseudo-id itself; the server expands it.
    categoryIds:
      categoryType === 'income' || categoryType === 'expense'
        ? [categoryType]
        : list('categoryIds', 'categoryId'),
    payeeIds: excluded !== null ? splitList(excluded) : list('payeeIds', 'payeeId'),
    payeeExclude: excluded !== null,
    tagIds: list('tagIds'),
    timePeriod: readPeriod(text('timePeriod'), text('startDate'), text('endDate')),
    startDate: text('startDate'),
    endDate: text('endDate'),
    search: text('search'),
    ...readAmount(text('amountFrom'), text('amountTo'), params.get('amountDirection')),
    statuses: toStatuses(list('statuses')),
    originalCurrencyCodes: list('originalCurrencyCodes'),
    tagKey: text('tagKey'),
    tagKeyOp: toTagKeyOp(params.get('tagKeyOp')),
    tagKeyValue: text('tagKeyValue'),
    hasAttachments: toTriState(params.get('hasAttachments')),
    fromSaved: toFromSaved(params.get(FROM_SAVED_PARAM), 'yes'),
    reportSide: reportSideFromLink(params),
    budgetFloat: budgetFloatFromLink(params),
    sankeyFlow: sankeyFlowFromLink(params),
  };
}

/** The filters this browser saved on the last visit. */
export function filtersFromStorage(): TransactionFilterState {
  if (typeof window === 'undefined') return EMPTY_TRANSACTION_FILTERS;
  const text = (key: string) => localStorage.getItem(key) ?? '';
  const list = (key: string): string[] => {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  };
  const startDate = text(STORAGE_KEYS.startDate);
  const endDate = text(STORAGE_KEYS.endDate);
  return {
    accountIds: list(STORAGE_KEYS.accountIds),
    institutionIds: list(STORAGE_KEYS.institutionIds),
    accountTypes: list(STORAGE_KEYS.accountTypes),
    taxAdvantaged: toTriState(text(STORAGE_KEYS.taxAdvantaged)),
    categoryIds: list(STORAGE_KEYS.categoryIds),
    payeeIds: list(STORAGE_KEYS.payeeIds),
    payeeExclude: text(STORAGE_KEYS.payeeExclude) === '1',
    tagIds: list(STORAGE_KEYS.tagIds),
    timePeriod: readPeriod(text(STORAGE_KEYS.timePeriod), startDate, endDate),
    startDate,
    endDate,
    search: text(STORAGE_KEYS.search),
    ...readAmount(
      text(STORAGE_KEYS.amountFrom),
      text(STORAGE_KEYS.amountTo),
      localStorage.getItem(STORAGE_KEYS.amountDirection),
    ),
    statuses: toStatuses(list(STORAGE_KEYS.statuses)),
    originalCurrencyCodes: list(STORAGE_KEYS.originalCurrencyCodes),
    tagKey: text(STORAGE_KEYS.tagKey),
    tagKeyOp: toTagKeyOp(text(STORAGE_KEYS.tagKeyOp)),
    tagKeyValue: text(STORAGE_KEYS.tagKeyValue),
    hasAttachments: toTriState(text(STORAGE_KEYS.hasAttachments)),
    fromSaved: toFromSaved(text(STORAGE_KEYS.fromSaved), '1'),
  };
}

export function saveFiltersToStorage(state: TransactionFilterState): void {
  for (const [name, key] of Object.entries(STORAGE_KEYS)) {
    const value = state[name as keyof typeof STORAGE_KEYS];
    if (Array.isArray(value)) localStorage.setItem(key, JSON.stringify(value));
    else if (typeof value === 'boolean') localStorage.setItem(key, value ? '1' : '');
    else localStorage.setItem(key, value);
  }
}

/** What `accountStatusFromLink` reads, for the saved filter left on; none without one. */
export function savedFilterStatusParams(): URLSearchParams {
  const status = typeof window === 'undefined' ? null : localStorage.getItem(SAVED_FILTER_STATUS_KEY);
  return new URLSearchParams(status ? { accountStatus: status, [FROM_SAVED_PARAM]: 'yes' } : {});
}

/** `null` when no saved filter's Show Accounts is in force. */
export function rememberSavedFilterStatus(status: string | null): void {
  if (status === null) localStorage.removeItem(SAVED_FILTER_STATUS_KEY);
  else localStorage.setItem(SAVED_FILTER_STATUS_KEY, status || 'all');
}

/** Forget every saved filter, the Show Accounts choice included. */
export function clearTransactionFilterStorage(): void {
  if (typeof window === 'undefined') return;
  for (const key of [
    ...Object.values(STORAGE_KEYS),
    ACCOUNT_STATUS_STORAGE_KEY,
    SAVED_FILTER_STATUS_KEY,
  ]) {
    localStorage.removeItem(key);
  }
}

/** Whether a KEY:VALUE condition narrows anything: a contains with no term does not. */
export function tagKeyConditionApplies(
  state: Pick<TransactionFilterState, 'tagKey' | 'tagKeyOp' | 'tagKeyValue'>,
): boolean {
  if (!state.tagKey.trim()) return false;
  const needsTerm = state.tagKeyOp === 'contains' || state.tagKeyOp === 'notContains';
  return !needsTerm || state.tagKeyValue.trim() !== '';
}

/** The page's own URL for these filters: `filtersFromParams` reads it back. */
export function filtersToParams(
  state: TransactionFilterState,
  { page = 1, accountStatus = null }: { page?: number; accountStatus?: string | null } = {},
): URLSearchParams {
  const params = new URLSearchParams();
  const setText = (name: string, value: string) => {
    if (value) params.set(name, value);
  };
  const setList = (name: string, values: readonly string[]) => {
    if (values.length > 0) params.set(name, values.join(','));
  };
  setText('reportSide', state.reportSide ?? '');
  for (const [key, value] of Object.entries(budgetFloatParams(state.budgetFloat))) {
    if (value) params.set(key, value);
  }
  for (const [key, value] of Object.entries(sankeyFlowParams(state.sankeyFlow, state.accountIds))) {
    params.set(key, value);
  }
  if (page > 1) params.set('page', String(page));
  if (accountStatus !== null) params.set('accountStatus', accountStatus || 'all');
  setList('accountIds', state.accountIds);
  setList('institutionIds', state.institutionIds);
  setList('accountTypes', state.accountTypes);
  setText('taxAdvantaged', state.taxAdvantaged);
  setList('categoryIds', state.categoryIds);
  // An exclude selection is written even when empty: `excludePayeeIds=` is
  // "every payee", which a reload must restore as every box ticked.
  if (state.payeeExclude) params.set('excludePayeeIds', state.payeeIds.join(','));
  else setList('payeeIds', state.payeeIds);
  setList('tagIds', state.tagIds);
  // The period travels beside its dates, so a reload or a bookmark of "This
  // month" is this month on the day it is opened.
  if (state.timePeriod !== 'custom' && state.timePeriod !== 'all_dates') {
    setText('timePeriod', state.timePeriod);
  }
  setText('startDate', state.startDate);
  setText('endDate', state.endDate);
  setText('search', state.search);
  setText('amountFrom', state.amountFrom);
  setText('amountTo', state.amountTo);
  setText('amountDirection', amountDirectionParam(state) ?? '');
  setList('statuses', state.statuses);
  setList('originalCurrencyCodes', state.originalCurrencyCodes);
  if (state.tagKey) {
    params.set('tagKey', state.tagKey);
    params.set('tagKeyOp', state.tagKeyOp);
    if (state.tagKeyOp === 'contains' || state.tagKeyOp === 'notContains') {
      setText('tagKeyValue', state.tagKeyValue);
    }
  }
  setText('hasAttachments', state.hasAttachments);
  if (state.fromSaved && params.toString() !== '') {
    params.set(FROM_SAVED_PARAM, state.fromSaved === true ? 'yes' : state.fromSaved);
  }
  return params;
}

/** The direction as the server reads it; undefined is a signed range, or none. */
function amountDirectionParam(state: AmountRange): AmountDirection | undefined {
  if (state.amountDirection === 'signed') return undefined;
  const bounded = state.amountFrom !== '' || state.amountTo !== '';
  return bounded || state.amountDirection !== 'any' ? state.amountDirection : undefined;
}

const listOrUndefined = <T,>(values: T[]): T[] | undefined =>
  values.length > 0 ? values : undefined;
const triStateParam = (value: TriState): boolean | undefined =>
  value === '' ? undefined : value === 'yes';

/**
 * What the register asks the server for, less the date range (in calendar view
 * the range is the month on screen). The list, its export, the chart, the info
 * panel, the calendar and a select-all bulk change all read this one object,
 * so none of them can describe other rows than the list shows.
 */
export function registerFiltersFromState(
  state: TransactionFilterState,
  accountIds: string[] | undefined,
) {
  return {
    accountIds,
    reportSide: state.reportSide,
    budgetFloat: state.budgetFloat,
    sankeyFlow: state.sankeyFlow,
    categoryIds: listOrUndefined(state.categoryIds),
    ...payeeSelectionParams({ ids: state.payeeIds, exclude: state.payeeExclude }),
    tagIds: listOrUndefined(state.tagIds),
    search: state.search || undefined,
    amountFrom: state.amountFrom ? parseFloat(state.amountFrom) : undefined,
    amountTo: state.amountTo ? parseFloat(state.amountTo) : undefined,
    amountDirection: amountDirectionParam(state),
    statuses: listOrUndefined(state.statuses),
    originalCurrencyCodes: listOrUndefined(state.originalCurrencyCodes),
    tagKey: state.tagKey || undefined,
    tagKeyOp: state.tagKeyOp,
    tagKeyValue: state.tagKeyValue || undefined,
    hasAttachments: triStateParam(state.hasAttachments),
  };
}

export type RegisterFilters = ReturnType<typeof registerFiltersFromState>;

/**
 * The part of the register's filters that describes rows whoever they belong
 * to, for a figure about one payee, one category or one tag key: that figure
 * names its own payee or category, and a report's scope is the register's.
 */
export function rowFilters({
  reportSide: _reportSide,
  budgetFloat: _budgetFloat,
  sankeyFlow: _sankeyFlow,
  categoryIds: _categoryIds,
  payeeIds: _payeeIds,
  excludePayeeIds: _excludePayeeIds,
  ...rest
}: RegisterFilters & { payeeIds?: string[]; excludePayeeIds?: string[] }) {
  return rest;
}
