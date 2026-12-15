import { addDaysYMD } from "../common/date-utils";
import { daysInMonth, formatYMD, parseYMD } from "../common/ymd-calendar";
import { taxYearRange } from "../built-in-reports/tax-year";

/**
 * Contribution windows of a retirement plan (docs/specs/retirement-accounts.md
 * sections 3-5): a plan year N runs from the day after the deadline of N-1
 * through the deadline of N, both inclusive. Pure and date-only: every date is
 * a `YYYY-MM-DD` string and the arithmetic is UTC, so no zone moves a day.
 */

/** The plan's default deadline, from which an unstored year's deadline derives. */
export interface PlanDeadlineDefaults {
  deadlineMonth: number;
  deadlineDay: number;
  /** 0: the deadline falls in the tax year's calendar year; 1: the next. */
  deadlineYearOffset: 0 | 1;
}

/** Tax year -> the deadline stored for it (`YYYY-MM-DD`). */
export type StoredDeadlines = ReadonlyMap<number, string>;

export interface PlanWindow {
  startDate: string;
  endDate: string;
  deadline: string;
  /** True when the year's deadline is the derived default, not a stored one. */
  deadlineIsDefault: boolean;
}

export interface TaxYearDates {
  startDate: string;
  endDate: string;
}

export interface DeadlineOrderViolation {
  /** The stored year whose deadline breaks the order. */
  taxYear: number;
  /** Which neighbouring year's deadline it is not strictly before/after. */
  neighbour: "previous" | "next";
}

/** The default deadline of `taxYear`, the day clamped to the month's length. */
export function defaultDeadline(
  defaults: PlanDeadlineDefaults,
  taxYear: number,
): string {
  const year = taxYear + defaults.deadlineYearOffset;
  const month = defaults.deadlineMonth;
  return formatYMD(
    year,
    month,
    Math.min(defaults.deadlineDay, daysInMonth(year, month)),
  );
}

/** The stored deadline of `taxYear` when it has one, else the default. */
export function deadlineOf(
  defaults: PlanDeadlineDefaults,
  storedYears: StoredDeadlines,
  taxYear: number,
): string {
  return storedYears.get(taxYear) ?? defaultDeadline(defaults, taxYear);
}

/** The window of `taxYear`: the day after N-1's deadline through N's. */
export function windowOf(
  defaults: PlanDeadlineDefaults,
  storedYears: StoredDeadlines,
  taxYear: number,
): PlanWindow {
  const deadline = deadlineOf(defaults, storedYears, taxYear);
  return {
    startDate: addDaysYMD(deadlineOf(defaults, storedYears, taxYear - 1), 1),
    endDate: deadline,
    deadline,
    deadlineIsDefault: !storedYears.has(taxYear),
  };
}

/**
 * The plan year whose window holds `date`. The deadline of N falls near
 * calendar year N + offset, so that gives the candidate; it then steps to a
 * neighbour while the date lies outside. Under RA-3 (strictly increasing
 * deadlines) the steps are few: a stored deadline moves a window by at most
 * the distance the order check allows.
 */
export function planYearOf(
  defaults: PlanDeadlineDefaults,
  storedYears: StoredDeadlines,
  date: string,
): number {
  let year = parseYMD(date).y - defaults.deadlineYearOffset;
  while (date > deadlineOf(defaults, storedYears, year)) {
    year += 1;
  }
  while (date <= deadlineOf(defaults, storedYears, year - 1)) {
    year -= 1;
  }
  return year;
}

/** True when the window's dates equal the tax-year range's. */
export function isAligned(
  window: Pick<PlanWindow, "startDate" | "endDate">,
  range: TaxYearDates,
): boolean {
  return (
    window.startDate === range.startDate && window.endDate === range.endDate
  );
}

/**
 * Convenience: is the window of `taxYear` the owner's tax year `taxYear`
 * (start month/day as `taxYearRange` takes them; absent means 1 January)?
 */
export function isAlignedToTaxYear(
  window: Pick<PlanWindow, "startDate" | "endDate">,
  taxYear: number,
  startMonth?: number | null,
  startDay?: number | null,
): boolean {
  return isAligned(window, taxYearRange(taxYear, startMonth, startDay));
}

/**
 * RA-3: for every stored year N, the deadline of N-1 < of N < of N+1,
 * strictly. Pass the stored map with a PUT applied (a removed deadline left
 * out) or the new defaults with the existing map for a PATCH. Returns the
 * first violation, lowest year first and the previous neighbour before the
 * next, or null when the windows partition the calendar.
 */
export function findDeadlineOrderViolation(
  defaults: PlanDeadlineDefaults,
  storedYears: StoredDeadlines,
): DeadlineOrderViolation | null {
  const years = [...storedYears.keys()].sort((a, b) => a - b);
  for (const taxYear of years) {
    const own = deadlineOf(defaults, storedYears, taxYear);
    if (deadlineOf(defaults, storedYears, taxYear - 1) >= own) {
      return { taxYear, neighbour: "previous" };
    }
    if (own >= deadlineOf(defaults, storedYears, taxYear + 1)) {
      return { taxYear, neighbour: "next" };
    }
  }
  return null;
}

/**
 * The Monday after the year's default deadline when that falls on a Saturday
 * or Sunday, else null. Knows no holidays and never moves a deadline itself.
 */
export function weekendSuggestion(
  defaults: PlanDeadlineDefaults,
  taxYear: number,
): string | null {
  const deadline = defaultDeadline(defaults, taxYear);
  const { y, m, d } = parseYMD(deadline);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (weekday === 6) return addDaysYMD(deadline, 2);
  if (weekday === 0) return addDaysYMD(deadline, 1);
  return null;
}
