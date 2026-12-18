import type { SortDirection } from '@/hooks/useSortableTable';
import type { Account } from '@/types/account';
import type { AppliedForecastOccurrence } from '@/types/banking-detail';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import { TransactionStatus, type Transaction } from '@/types/transaction';
import { fromMoneyUnits, toMoneyUnits } from './format';
import { rowAffectsBalance } from './running-balance';

/**
 * Scheduled occurrences drawn in the Transactions register as projected rows
 * (issue #3131).
 *
 * The occurrences are the ones the account's balance forecast applied
 * (`GET /accounts/:id/balance-forecast`, `occurrences`), at the amounts the
 * line moved by, so the rows and the Balance History chart above them are one
 * answer. Nothing here prices an occurrence or decides which account it
 * touches; it places the server's rows on a page and runs the balance down
 * them.
 */

/** The id prefix that marks a register row as a scheduled occurrence, never a posted one. */
const SCHEDULED_ROW_PREFIX = 'scheduled:';

/** A scheduled occurrence as the register draws it. */
export interface ScheduledRegisterRow {
  /** The synthetic row id, `scheduled:<scheduleId>:<originalDate>`. */
  id: string;
  occurrence: AppliedForecastOccurrence;
  /** The schedule, when it is among the reader's own (a joint owner's is not). */
  schedule: ScheduledTransaction | null;
  /** The row in the shape the register's layouts draw. */
  transaction: Transaction;
}

export function scheduledRowId(occurrence: AppliedForecastOccurrence): string {
  return `${SCHEDULED_ROW_PREFIX}${occurrence.scheduledTransactionId}:${occurrence.originalDate}`;
}

/** Whether a register row is a scheduled occurrence rather than a posted transaction. */
export function isScheduledRowId(id: string): boolean {
  return id.startsWith(SCHEDULED_ROW_PREFIX);
}

/**
 * Which of the forecast's occurrences this page of the register lists.
 *
 * Only an occurrence inside the register's date range, and on the page whose
 * span of dates holds its own date. The page that holds the newest rows also
 * takes every occurrence newer than them, and the page with the oldest rows
 * every occurrence older, so each occurrence in range is listed on some page.
 * An empty page (nothing posted in the range) lists them all.
 */
export function scheduledOccurrencesOnPage(
  occurrences: ReadonlyArray<AppliedForecastOccurrence>,
  pageRows: ReadonlyArray<{ transactionDate: string }>,
  direction: SortDirection,
  page: number,
  totalPages: number,
  startDate: string,
  endDate: string,
): AppliedForecastOccurrence[] {
  const inRange = occurrences.filter(
    (o) =>
      (!startDate || o.occurrenceDate >= startDate) && (!endDate || o.occurrenceDate <= endDate),
  );
  if (pageRows.length === 0) return inRange;
  let oldest = pageRows[0].transactionDate;
  let newest = oldest;
  for (const row of pageRows) {
    if (row.transactionDate < oldest) oldest = row.transactionDate;
    if (row.transactionDate > newest) newest = row.transactionDate;
  }
  const lastPage = Math.max(totalPages, 1);
  const holdsNewest = direction === 'asc' ? page >= lastPage : page <= 1;
  const holdsOldest = direction === 'asc' ? page <= 1 : page >= lastPage;
  return inRange.filter(
    (o) =>
      (holdsOldest || o.occurrenceDate >= oldest) && (holdsNewest || o.occurrenceDate <= newest),
  );
}

/**
 * The occurrence in the shape the register's rows draw: the schedule's payee,
 * category and memo, the forecast's signed amount on this account, on the
 * date it falls on. Never a transfer or a split here: there is no linked leg
 * to open, and the amount is already this account's side of it.
 */
export function toScheduledRegisterRow(
  occurrence: AppliedForecastOccurrence,
  schedule: ScheduledTransaction | null,
  account: Account,
): ScheduledRegisterRow {
  const id = scheduledRowId(occurrence);
  const payeeName = schedule?.payeeName || schedule?.payee?.name || occurrence.name;
  const transaction: Transaction = {
    id,
    userId: account.userId,
    accountId: account.id,
    account,
    transactionDate: occurrence.occurrenceDate,
    payeeId: schedule?.payeeId ?? null,
    payeeName,
    payee: schedule?.payee ?? null,
    // A transfer's category names the other leg's movement, and a split's
    // lines are not this row's; neither is drawn on the projected row.
    categoryId: schedule && !schedule.isTransfer && !schedule.isSplit ? schedule.categoryId : null,
    category: schedule && !schedule.isTransfer && !schedule.isSplit ? schedule.category : null,
    amount: occurrence.amount,
    currencyCode: account.currencyCode,
    exchangeRate: null,
    originalAmount: null,
    originalCurrencyCode: null,
    description: schedule?.description ?? null,
    referenceNumber: null,
    status: TransactionStatus.UNRECONCILED,
    isCleared: false,
    isReconciled: false,
    isVoid: false,
    reconciledDate: null,
    isSplit: false,
    parentTransactionId: null,
    isTransfer: false,
    linkedTransactionId: null,
    createdAt: '',
    updatedAt: '',
  };
  return { id, occurrence, schedule, transaction };
}

/**
 * The page's rows in the order the register draws them: the posted rows in
 * the order the server sent them, each scheduled row among them by its date.
 * A scheduled row comes after the posted rows of its own day in time (it has
 * not been posted yet), so it is drawn above them newest-first and below them
 * oldest-first. `scheduled` is in time order.
 */
export function mergeScheduledRows(
  posted: ReadonlyArray<Transaction>,
  scheduled: ReadonlyArray<Transaction>,
  direction: SortDirection,
): Transaction[] {
  if (scheduled.length === 0) return [...posted];
  const chronological = direction === 'asc' ? [...posted] : [...posted].reverse();
  const merged: Transaction[] = [];
  let next = 0;
  for (const row of chronological) {
    // Everything due before this posted row's day goes in first.
    while (next < scheduled.length && scheduled[next].transactionDate < row.transactionDate) {
      merged.push(scheduled[next]);
      next += 1;
    }
    merged.push(row);
  }
  while (next < scheduled.length) {
    merged.push(scheduled[next]);
    next += 1;
  }
  return direction === 'asc' ? merged : merged.reverse();
}

/**
 * The register's running balance with the scheduled occurrences projected in.
 *
 * `ledger` is the posted rows' balance (`walkRunningBalances` over the
 * server's seed). Every occurrence counts from the day the forecast applied
 * it (`appliedOn`, tomorrow for one already due), so:
 *
 *  - a posted row dated today or earlier keeps its ledger balance, a fact;
 *  - a posted row dated after today, and a scheduled row, carry the ledger
 *    balance plus every occurrence applied up to it, which is the line the
 *    chart draws;
 *  - an occurrence listed on a day that has already come (overdue, or due
 *    today) has no balance of its own: it moves the balance tomorrow, not on
 *    the day it is listed under.
 *
 * Every occurrence the forecast applied counts, not only the ones this page
 * lists, so a later page's balances are right too. Summed in integer units of
 * `decimals`. An empty `ledger` (no seed) stays empty: no balance is not a
 * balance of nothing.
 */
export function projectScheduledBalances(
  posted: ReadonlyArray<Transaction>,
  ledger: ReadonlyMap<string, number>,
  occurrences: ReadonlyArray<AppliedForecastOccurrence>,
  direction: SortDirection,
  today: string,
  decimals: number,
  displayAmounts?: ReadonlyMap<string, number>,
): Map<string, number> {
  const balances = new Map<string, number>();
  if (ledger.size === 0) return balances;
  const chronological = direction === 'asc' ? [...posted] : [...posted].reverse();
  if (chronological.length > 0 && !ledger.has(chronological[0].id)) return balances;

  // The ledger balance before the page's oldest row: the starting point for
  // an occurrence applied before anything on this page.
  let ledgerUnits = BigInt(0);
  if (chronological.length > 0) {
    const oldest = chronological[0];
    const moved = rowAffectsBalance(oldest)
      ? (displayAmounts?.get(oldest.id) ?? Number(oldest.amount))
      : 0;
    ledgerUnits =
      toMoneyUnits(ledger.get(oldest.id) as number, decimals) -
      (Number.isFinite(moved) ? toMoneyUnits(moved, decimals) : BigInt(0));
  } else {
    // A page with no posted rows has no seed of its own to project from.
    return balances;
  }

  const events = [
    ...chronological.map((row, index) => ({
      date: row.transactionDate,
      order: 0,
      index,
      row,
      occurrence: null as AppliedForecastOccurrence | null,
    })),
    ...occurrences.map((occurrence, index) => ({
      date: occurrence.appliedOn,
      order: 1,
      index,
      row: null as Transaction | null,
      occurrence,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.index - b.index);

  let projectedUnits = BigInt(0);
  for (const event of events) {
    if (event.row) {
      const balance = ledger.get(event.row.id);
      if (balance === undefined) continue;
      ledgerUnits = toMoneyUnits(balance, decimals);
      balances.set(event.row.id, fromMoneyUnits(ledgerUnits + projectedUnits, decimals));
    } else if (event.occurrence) {
      projectedUnits += toMoneyUnits(event.occurrence.amount, decimals);
      if (event.occurrence.occurrenceDate > today) {
        balances.set(
          scheduledRowId(event.occurrence),
          fromMoneyUnits(ledgerUnits + projectedUnits, decimals),
        );
      }
    }
  }
  return balances;
}
