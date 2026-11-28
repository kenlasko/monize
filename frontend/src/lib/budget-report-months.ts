/**
 * The calendar-month window a budget report asks the server for.
 *
 * The budget reports are month-granular, so a report period
 * (`useReportPeriod().resolvedRange`) becomes the months it touches: the month
 * of its first day to the month of its last. MTD and 1M therefore ask for the
 * same month, and All Time (no first day) sends only `endMonth`, which the
 * server reads as "from the budget's first month".
 *
 * One exception: a rolling year (the current 1Y/2Y/5Y, 29 Nov 2025-28 Nov 2026)
 * opens on the day after today's date some years back, so its first month holds
 * only a sliver of days. Counting it would make a thirteen-month year; it is
 * left out, and the year is the twelve whole months ending this one.
 */
export interface BudgetReportMonths {
  /** First month, `YYYY-MM`; absent for All Time. */
  startMonth?: string;
  /** Last month, `YYYY-MM`. */
  endMonth: string;
}

/** A month count (the older `months` form, ending this month) or a window. */
export type BudgetReportPeriod = number | BudgetReportMonths;

import { shiftDate, shiftMonth } from './calendar-month';

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The months `range` covers, or `null` when it names none a server would
 * accept: a custom range with a date missing or its start after its end.
 */
export function budgetReportMonths(range: {
  start: string;
  end: string;
}): BudgetReportMonths | null {
  if (!YMD.test(range.end)) return null;
  const endMonth = range.end.slice(0, 7);
  if (range.start === '') return { endMonth };
  if (!YMD.test(range.start)) return null;
  let startMonth = range.start.slice(0, 7);
  if (startMonth > endMonth) return null;
  if (!range.start.endsWith('-01') && shiftDate(range.start, -1).slice(5) === range.end.slice(5)) {
    startMonth = shiftMonth(startMonth, 1);
  }
  return { startMonth, endMonth };
}

/** The query parameters a report period travels as. */
export function reportPeriodParams(
  period: BudgetReportPeriod,
): { months: number } | { startMonth?: string; endMonth: string } {
  if (typeof period === 'number') return { months: period };
  return period.startMonth === undefined
    ? { endMonth: period.endMonth }
    : { startMonth: period.startMonth, endMonth: period.endMonth };
}
