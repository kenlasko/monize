import type { SortDirection } from '@/hooks/useSortableTable';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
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
 * Whether a register request narrows the account's rows to a subset (a
 * category, payee, tag, search, amount or status filter): such a page is not
 * the ledger a projection describes, so it lists no scheduled rows. The
 * account selection and the tag operator alone narrow nothing.
 */
export function registerNarrowed(filters: Readonly<Record<string, unknown>>): boolean {
  return Object.entries(filters).some(
    ([key, value]) => key !== 'accountIds' && key !== 'tagKeyOp' && value !== undefined,
  );
}

/**
 * Which of the forecast's occurrences this page of the register lists.
 *
 * Only an occurrence inside the register's date range, and each on exactly one
 * page: the one where the merge (`mergeScheduledRows`) would draw it among the
 * whole register's rows. A page takes what falls from its own first row up to
 * the next page's first row (`nextPageFirstDate`), so an occurrence dated in
 * the gap between two pages, or on a day split across them, is listed once.
 * The first page also takes everything drawn before its first row, and the
 * last page (`nextPageFirstDate` null) everything after its last.
 *
 * `nextPageFirstDate` undefined means the next page's first row could not be
 * read: the page then lists only what falls within its own rows, which can
 * leave an occurrence in the gap unlisted but never lists one twice.
 */
export function scheduledOccurrencesOnPage(
  occurrences: ReadonlyArray<AppliedForecastOccurrence>,
  pageRows: ReadonlyArray<{ transactionDate: string }>,
  direction: SortDirection,
  isFirstPage: boolean,
  nextPageFirstDate: string | null | undefined,
  startDate: string,
  endDate: string,
): AppliedForecastOccurrence[] {
  const inRange = occurrences.filter(
    (o) =>
      (!startDate || o.occurrenceDate >= startDate) && (!endDate || o.occurrenceDate <= endDate),
  );
  if (pageRows.length === 0) return inRange;
  // Drawn above a posted row dated `date`: newest-first, a scheduled row sits
  // above the posted rows of its own day; oldest-first, below them.
  const drawnBefore = (o: AppliedForecastOccurrence, date: string) =>
    direction === 'desc' ? o.occurrenceDate >= date : o.occurrenceDate < date;
  const first = pageRows[0].transactionDate;
  const last = pageRows[pageRows.length - 1].transactionDate;
  return inRange.filter((o) => {
    if (!isFirstPage && drawnBefore(o, first)) return false;
    if (nextPageFirstDate === null) return true;
    if (nextPageFirstDate !== undefined) return drawnBefore(o, nextPageFirstDate);
    return direction === 'desc' ? o.occurrenceDate >= last : o.occurrenceDate <= last;
  });
}

/**
 * The occurrence in the shape the register's rows draw: the schedule's payee,
 * the occurrence's own category and memo (an override's where it states them,
 * as the server resolved them), the forecast's signed amount on this account,
 * on the date it falls on. Never a transfer or a split here: there is no
 * linked leg to open, and the amount is already this account's side of it.
 */
export function toScheduledRegisterRow(
  occurrence: AppliedForecastOccurrence,
  schedule: ScheduledTransaction | null,
  account: Account,
  categoryById: ReadonlyMap<string, Category>,
): ScheduledRegisterRow {
  const id = scheduledRowId(occurrence);
  const payeeName = schedule?.payeeName || schedule?.payee?.name || occurrence.name;
  // A schedule the reader cannot see might be a transfer, whose category is
  // the other leg's: no category is drawn then.
  const drawsCategory = schedule !== null && !schedule.isTransfer && !occurrence.isSplit;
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
    categoryId: drawsCategory ? occurrence.categoryId : null,
    category: drawsCategory && occurrence.categoryId ? (categoryById.get(occurrence.categoryId) ?? null) : null,
    amount: occurrence.amount,
    currencyCode: account.currencyCode,
    exchangeRate: null,
    originalAmount: null,
    originalCurrencyCode: null,
    description: occurrence.description,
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
 *    It counts before tomorrow's posted rows, so their balances and the
 *    day's close include it, as the chart's point for tomorrow does.
 *
 * Every occurrence the forecast applied counts, not only the ones this page
 * lists, so a later page's balances are right too. Summed in integer units of
 * `decimals`. An empty `ledger` (no seed) stays empty: no balance is not a
 * balance of nothing.
 *
 * A page with no posted rows (a range with nothing posted in it, such as one
 * that starts tomorrow) has no ledger, and the server sends no seed for it.
 * Nothing posted falls on any day it lists, so each occurrence's balance is
 * the forecast's own (`forecastPoints`): the balance the line reached before
 * the day it was applied on, plus that day's occurrences up to and including
 * it. Without forecast points it stays empty.
 */
export function projectScheduledBalances(
  posted: ReadonlyArray<Transaction>,
  ledger: ReadonlyMap<string, number>,
  occurrences: ReadonlyArray<AppliedForecastOccurrence>,
  direction: SortDirection,
  today: string,
  decimals: number,
  displayAmounts?: ReadonlyMap<string, number>,
  forecastPoints?: ReadonlyArray<{ date: string; balance: number }>,
): Map<string, number> {
  const balances = new Map<string, number>();
  const chronological = direction === 'asc' ? [...posted] : [...posted].reverse();
  if (chronological.length === 0) {
    return projectFromForecast(occurrences, forecastPoints ?? [], today, decimals);
  }

  // The ledger balance before the page's oldest row: the starting point for
  // an occurrence applied before anything on this page.
  const oldest = chronological[0];
  const oldestBalance = ledger.get(oldest.id);
  if (oldestBalance === undefined) return balances;
  const moved = rowAffectsBalance(oldest)
    ? (displayAmounts?.get(oldest.id) ?? Number(oldest.amount))
    : 0;
  let ledgerUnits =
    toMoneyUnits(oldestBalance, decimals) -
    (Number.isFinite(moved) ? toMoneyUnits(moved, decimals) : BigInt(0));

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
      order: appliedOrder(occurrence),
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

/** An occurrence's place among the events of the day it is applied on. */
function appliedOrder(occurrence: AppliedForecastOccurrence): number {
  // One already due (applied on a later day than its own) counts from the
  // start of the day it lands on, before that day's posted rows, as the
  // chart's point for the day does; one due that day comes after them.
  return occurrence.appliedOn === occurrence.occurrenceDate ? 1 : -1;
}

/** `projectScheduledBalances` for a page with no posted rows: the forecast's figures. */
function projectFromForecast(
  occurrences: ReadonlyArray<AppliedForecastOccurrence>,
  points: ReadonlyArray<{ date: string; balance: number }>,
  today: string,
  decimals: number,
): Map<string, number> {
  const balances = new Map<string, number>();
  if (points.length === 0) return balances;
  const ordered = occurrences
    .map((occurrence, index) => ({ occurrence, index }))
    .sort(
      (a, b) =>
        a.occurrence.appliedOn.localeCompare(b.occurrence.appliedOn) ||
        appliedOrder(a.occurrence) - appliedOrder(b.occurrence) ||
        a.index - b.index,
    );
  let next = 0;
  let before: number | null = null;
  let day = '';
  let dayUnits = BigInt(0);
  for (const { occurrence } of ordered) {
    if (occurrence.appliedOn !== day) {
      day = occurrence.appliedOn;
      // The line's balance at the start of the day: its last point before it.
      while (next < points.length && points[next].date < day) {
        before = points[next].balance;
        next += 1;
      }
      if (before === null) continue;
      dayUnits = toMoneyUnits(before, decimals);
    }
    if (before === null) continue;
    dayUnits += toMoneyUnits(occurrence.amount, decimals);
    if (occurrence.occurrenceDate > today) {
      balances.set(scheduledRowId(occurrence), fromMoneyUnits(dayUnits, decimals));
    }
  }
  return balances;
}
