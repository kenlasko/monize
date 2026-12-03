import type { SortState } from '@/hooks/useSortableTable';
import type { HideableColumn } from '@/lib/hidden-columns';

/**
 * Which column the brokerage register (the Investments page's Brokerage tab)
 * is sorted by.
 *
 * The browser's half of a contract: the server declares the same list in
 * `backend/src/securities/investment-register-order.ts`, and
 * `investment-register-sort.contract.spec.ts` fails when the two differ.
 */
export const INVESTMENT_TRANSACTION_SORT_FIELDS = [
  'date',
  'account',
  'action',
  'symbol',
  'shares',
  'price',
  'charges',
  'total',
  'status',
] as const;

export type InvestmentTransactionSortField = (typeof INVESTMENT_TRANSACTION_SORT_FIELDS)[number];

export type InvestmentTransactionSort = SortState<InvestmentTransactionSortField>;

/**
 * Where the brokerage register's sort is remembered: browser-local, like the
 * Transactions page's (`TRANSACTION_SORT_STORAGE_KEY`), and its own entry,
 * since the two registers have different columns.
 */
export const INVESTMENT_TRANSACTION_SORT_STORAGE_KEY = 'investments.brokerage.sort';

export const DEFAULT_INVESTMENT_TRANSACTION_SORT: InvestmentTransactionSort = {
  field: 'date',
  direction: 'desc',
};

/**
 * What clicking a column header does: the same column reverses, and a new one
 * starts the way it is read. The date reads newest first, the money and share
 * columns largest first, everything else A to Z.
 */
export function nextInvestmentTransactionSort(
  previous: InvestmentTransactionSort,
  field: InvestmentTransactionSortField,
): InvestmentTransactionSort {
  if (previous.field === field) {
    return { field, direction: previous.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { field, direction: DESCENDING_FIRST.has(field) ? 'desc' : 'asc' };
}

const DESCENDING_FIRST: ReadonlySet<InvestmentTransactionSortField> = new Set([
  'date',
  'shares',
  'price',
  'charges',
  'total',
]);

/**
 * The sort in force, which is not always the one stored.
 *
 * A remembered value the server would refuse (a field this build dropped, a
 * hand-edited entry) falls back to the default rather than turning every read
 * into a 400 with no header on screen to change it. A column the reader has
 * hidden falls back too, storage untouched: its header is absent at every
 * width, so the register would be ordered by something nobody can see or
 * click back. Showing the column again restores the remembered sort.
 */
export function resolveInvestmentRegisterSort(
  sort: InvestmentTransactionSort | undefined,
  hiddenColumns: ReadonlySet<HideableColumn<'investmentRegister'>>,
): InvestmentTransactionSort {
  const usable =
    !!sort &&
    (INVESTMENT_TRANSACTION_SORT_FIELDS as readonly string[]).includes(sort.field) &&
    (sort.direction === 'asc' || sort.direction === 'desc');
  if (!usable) return DEFAULT_INVESTMENT_TRANSACTION_SORT;
  if ((hiddenColumns as ReadonlySet<string>).has(sort.field)) {
    return DEFAULT_INVESTMENT_TRANSACTION_SORT;
  }
  return sort;
}

/**
 * A state updater that adopts `next` only when it names a different order, so
 * a reload in the same order keeps the previous object and React skips the
 * re-render, as it does for the rows themselves when a reload returns them
 * unchanged.
 */
export function adoptSort<S extends SortState<string>>(next: S): (previous: S | undefined) => S {
  return (previous) =>
    previous && previous.field === next.field && previous.direction === next.direction ? previous : next;
}
