import type { SortState } from '@/hooks/useSortableTable';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import {
  nextOccurrenceAutoPosts,
  nextOccurrenceDueDate,
  nextOccurrenceEffectiveAmount,
} from '@/lib/scheduled-effective-amount';

/** Every column of the Bills & Deposits list sorts, in the order they are drawn. */
export const BILLS_SORT_FIELDS = [
  'name',
  'account',
  'category',
  'amount',
  'schedule',
  'lastPaid',
  'autoPost',
] as const;

export type BillsSortField = (typeof BILLS_SORT_FIELDS)[number];

export type BillsSort = SortState<BillsSortField>;

/** Where the Bills page remembers its sort in this browser. */
export const BILLS_SORT_STORAGE_KEY = 'bills.list.sort';

/** The list opens in the order the money moves: soonest next occurrence first. */
export const DEFAULT_BILLS_SORT: BillsSort = { field: 'schedule', direction: 'asc' };

const FIELDS: ReadonlySet<string> = new Set<string>(BILLS_SORT_FIELDS);

/**
 * The sort that is actually applied. A stored value that is not a Bills sort
 * (a hand-edited or stale key) is the default.
 */
export function resolveBillsSort(sort: BillsSort | null | undefined): BillsSort {
  const valid =
    sort != null &&
    FIELDS.has(sort.field) &&
    (sort.direction === 'asc' || sort.direction === 'desc');
  return valid ? sort : DEFAULT_BILLS_SORT;
}

/**
 * The sort after a header click: the column in force flips its direction,
 * any other column starts ascending. Toggled from the sort on screen, never
 * the stored one, so a click always moves the arrow it is next to.
 */
export function nextBillsSort(current: BillsSort, field: BillsSortField): BillsSort {
  if (current.field === field) {
    return { field, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { field, direction: 'asc' };
}

/**
 * What the Auto-Post column shows for a schedule, decided once for the chip
 * and the sort: `on` / `off` is the schedule's own setting as the cron reads
 * it (an estimated schedule never auto-posts), `nextOn` / `nextOff` an active
 * schedule whose next occurrence departs from it (`nextOccurrenceAutoPosts`).
 */
export type AutoPostState = 'on' | 'nextOn' | 'nextOff' | 'off';

export function autoPostState(st: ScheduledTransaction): AutoPostState {
  const scheduleAutoPosts = st.autoPost && !st.amountIsEstimated;
  const nextAutoPosts = nextOccurrenceAutoPosts(st);
  if (st.isActive && nextAutoPosts !== scheduleAutoPosts) {
    return nextAutoPosts ? 'nextOn' : 'nextOff';
  }
  return scheduleAutoPosts ? 'on' : 'off';
}

/**
 * The day the schedule last posted (`last_posted_date`), as a calendar date,
 * or `null` when it never has. Read once for the Last Paid cell, the sort and
 * the export.
 */
export function lastPaidDate(st: ScheduledTransaction): string | null {
  return st.lastPostedDate ? String(st.lastPostedDate).split('T')[0] : null;
}

/** Ascending runs from posted by hand to posted automatically. */
const AUTO_POST_RANK: Record<AutoPostState, number> = {
  off: 0,
  nextOff: 1,
  nextOn: 2,
  on: 3,
};

export interface BillsSortContext {
  /**
   * The amount converted into the reader's default currency, `null` when that
   * pair has no rate. Amounts in different currencies are never ranked by
   * their bare numbers.
   */
  convertToDefault: (amount: number, fromCurrency: string) => number | null;
  /** The text the Category column shows for the row, `null` for its dash. */
  categoryText: (st: ScheduledTransaction) => string | null;
}

/**
 * The value a column sorts by: what the row shows. Amount is the next
 * occurrence's signed effective amount (so bills and deposits fall on either
 * side of zero), `null` when the server could not price it or no rate
 * converts it; Schedule is the date the next occurrence falls on.
 */
function sortValue(
  st: ScheduledTransaction,
  field: BillsSortField,
  context: BillsSortContext,
): string | number | null {
  switch (field) {
    case 'name':
      return st.name;
    case 'account':
      return st.account?.name ?? null;
    case 'category':
      return context.categoryText(st);
    case 'amount': {
      const effective = nextOccurrenceEffectiveAmount(st);
      if (effective.amount === null) return null;
      return context.convertToDefault(effective.amount, effective.currencyCode);
    }
    case 'schedule':
      return nextOccurrenceDueDate(st);
    case 'lastPaid':
      return lastPaidDate(st);
    case 'autoPost':
      return AUTO_POST_RANK[autoPostState(st)];
  }
}

function compareKnown(a: string | number, b: string | number): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true });
}

/**
 * The schedules in the list's order, as a new array. A value that is unknown
 * or absent (never posted, no rate, no category) sorts after every known one
 * in either direction, and ties fall back to the next occurrence's date, then
 * the name, so the order is stable.
 */
export function sortBills(
  rows: readonly ScheduledTransaction[],
  sort: BillsSort,
  context: BillsSortContext,
): ScheduledTransaction[] {
  const sign = sort.direction === 'asc' ? 1 : -1;
  // Each row's keys are worked out once, not once per comparison: a
  // conversion with no rate logs, and would log O(n log n) times.
  const keyed = rows.map((st) => ({
    st,
    value: sortValue(st, sort.field, context),
    due: nextOccurrenceDueDate(st),
  }));
  keyed.sort((a, b) => {
    const av = a.value;
    const bv = b.value;
    if (av === null && bv !== null) return 1;
    if (bv === null && av !== null) return -1;
    const primary = av === null || bv === null ? 0 : sign * compareKnown(av, bv);
    if (primary !== 0) return primary;
    const byDate = compareKnown(a.due, b.due);
    return byDate !== 0 ? byDate : compareKnown(a.st.name, b.st.name);
  });
  return keyed.map((k) => k.st);
}

/** The translated words the Category column draws for a row that has no category of its own. */
export interface ScheduledCategoryWords {
  investment: string;
  transfer: string;
  split: (count: number) => string;
}

/**
 * The text the Category column shows, decided once for the chip and the
 * sort: an investment's action and symbol, the transfer and split badges, or
 * the category's whole "Parent: Child" label (its own name when none is
 * known). `null` is the column's dash.
 */
export function scheduledCategoryText(
  st: ScheduledTransaction,
  words: ScheduledCategoryWords,
  categoryLabel: string | null,
): string | null {
  if (st.isInvestment) {
    const action = st.investmentAction || words.investment;
    return st.investmentSecurity?.symbol ? `${action}: ${st.investmentSecurity.symbol}` : action;
  }
  if (st.isTransfer) return words.transfer;
  if (st.isSplit) return words.split(st.splits?.length || 0);
  if (st.category) return categoryLabel ?? st.category.name;
  return null;
}
