import { readPageSnapshot, writePageSnapshot } from '@/lib/page-snapshot';
import type { Account } from '@/types/account';
import type { InvestmentTransaction, InvestmentTransactionPaginationInfo } from '@/types/investment';
import type { TransactionFilters } from '@/components/investments/InvestmentTransactionList';
import {
  DEFAULT_INVESTMENT_TRANSACTION_SORT,
  type InvestmentTransactionSort,
} from '@/lib/investment-transaction-sort';

/**
 * What the Investments page last drew, so a return draws it at once
 * (`page-snapshot.ts`). The accounts are the same whatever is selected; the
 * summary and the first page of the unfiltered register carry the selection
 * that produced them, so a return under another selection waits for its own
 * answer. One entry each, holding the latest selection's answer: a key per
 * selection kept a full portfolio summary for every selection the tab had
 * ever seen.
 */
export const ACCOUNTS_SNAPSHOT_KEY = 'investments:accounts';
export interface InvestmentAccountsSnapshot {
  accounts?: Account[];
  allAccounts?: Account[];
}
export function selectionKey(accountIds: readonly string[]): string {
  return [...accountIds].sort().join(',');
}
export const SUMMARY_SNAPSHOT_KEY = 'investments:summary';
const TRANSACTIONS_SNAPSHOT_KEY = 'investments:transactions';
export interface InvestmentTransactionsSnapshot {
  data: InvestmentTransaction[];
  pagination: InvestmentTransactionPaginationInfo | null;
  /**
   * The order the rows were fetched in. A page 1 sorted by symbol is a
   * different set of rows from page 1 by date, so a return under another sort
   * waits for its own answer. Absent on a snapshot written before the register
   * could be sorted, which was the date, newest first.
   */
  sort?: InvestmentTransactionSort;
}
interface SelectionSnapshot<T> {
  selection: string;
  value: T;
}
/** The stored answer, only when it was produced for this selection. */
export function readSelectionSnapshot<T>(key: string, accountIds: readonly string[]): T | undefined {
  const stored = readPageSnapshot<SelectionSnapshot<T>>(key);
  return stored && stored.selection === selectionKey(accountIds) ? stored.value : undefined;
}
export function writeSelectionSnapshot<T>(key: string, accountIds: readonly string[], value: T): void {
  writePageSnapshot<SelectionSnapshot<T>>(key, { selection: selectionKey(accountIds), value });
}
export function rememberAccounts(update: InvestmentAccountsSnapshot): void {
  writePageSnapshot<InvestmentAccountsSnapshot>(ACCOUNTS_SNAPSHOT_KEY, {
    ...readPageSnapshot<InvestmentAccountsSnapshot>(ACCOUNTS_SNAPSHOT_KEY),
    ...update,
  });
}

/** The brokerage register's last landing page, only when it answered this selection and this sort. */
export function readTransactionsSnapshot(
  accountIds: readonly string[],
  sort: InvestmentTransactionSort,
): InvestmentTransactionsSnapshot | undefined {
  const stored = readSelectionSnapshot<InvestmentTransactionsSnapshot>(TRANSACTIONS_SNAPSHOT_KEY, accountIds);
  if (!stored) return undefined;
  const storedSort = stored.sort ?? DEFAULT_INVESTMENT_TRANSACTION_SORT;
  return storedSort.field === sort.field && storedSort.direction === sort.direction ? stored : undefined;
}

/**
 * Whether the brokerage filters narrow nothing: the only filters the
 * remembered landing page answers. A filter remembered across visits (#2737)
 * asks for other rows, so a return under one draws nothing from the snapshot.
 */
export function isUnfilteredLanding(filters: TransactionFilters): boolean {
  return (
    !filters.securityIds?.length &&
    !filters.action &&
    !filters.search?.trim() &&
    !filters.startDate &&
    !filters.endDate &&
    !filters.needsChargeReview
  );
}

/**
 * Remembers the brokerage register's answer when it is the view a return
 * lands on: page 1 with no filter.
 */
export function rememberTransactionsLanding(
  accountIds: readonly string[],
  page: number,
  filters: TransactionFilters,
  snapshot: InvestmentTransactionsSnapshot & { sort: InvestmentTransactionSort },
): void {
  if (page === 1 && isUnfilteredLanding(filters)) {
    writeSelectionSnapshot<InvestmentTransactionsSnapshot>(TRANSACTIONS_SNAPSHOT_KEY, accountIds, snapshot);
  }
}
