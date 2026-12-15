import { daysInMonth } from '@/lib/helpers/days-in-month';
import { RETIREMENT_PLAN_MAX_TAX_YEAR, RETIREMENT_PLAN_MIN_TAX_YEAR } from '@/types/retirement-plan';

/**
 * A retirement plan's contribution windows, mirrored from
 * `backend/src/retirement-plans/retirement-plan-window.ts`
 * (docs/specs/retirement-accounts.md sections 3 and 4) as pure functions over
 * `YYYY-MM-DD` strings. The forms use them to show the window a deadline
 * would give before the server has answered; a stored plan's window is always
 * the server's (`RetirementPlanSummary.window`).
 */

/** The plan's default deadline, from which a year with none of its own derives. */
export interface PlanDeadlineDefaults {
  deadlineMonth: number;
  deadlineDay: number;
  /** 0: the deadline falls in the tax year's calendar year; 1: the next. */
  deadlineYearOffset: 0 | 1;
}

/** Tax year -> the deadline stored for it. */
export type StoredDeadlines = ReadonlyMap<number, string>;

/** How long before its deadline a window reads as ending soon, in calendar months. */
const ENDING_SOON_MONTHS = 2;

const DAY_MS = 86_400_000;

const pad = (value: number) => String(value).padStart(2, '0');

const ymd = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;

/** The UTC instant of a calendar date; only ever compared or stepped by whole days. */
function utcOf(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function addDays(date: string, days: number): string {
  const next = new Date(utcOf(date) + days * DAY_MS);
  return ymd(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

/** The default deadline of `taxYear`, the day clamped to the month's length. */
export function defaultDeadline(defaults: PlanDeadlineDefaults, taxYear: number): string {
  const year = taxYear + defaults.deadlineYearOffset;
  const month = defaults.deadlineMonth;
  return ymd(year, month, Math.min(defaults.deadlineDay, daysInMonth(year, month)));
}

/** The stored deadlines of a plan, as the window functions read them. */
export function storedDeadlinesOf(
  years: readonly { taxYear: number; deadline: string | null }[],
): StoredDeadlines {
  return new Map(
    years.flatMap((year) => (year.deadline === null ? [] : [[year.taxYear, year.deadline] as const])),
  );
}

/** The window of `taxYear`: the day after the previous deadline through its own. */
export function windowOf(
  defaults: PlanDeadlineDefaults,
  stored: StoredDeadlines,
  taxYear: number,
): { startDate: string; endDate: string } {
  const deadlineOf = (year: number) => stored.get(year) ?? defaultDeadline(defaults, year);
  return { startDate: addDays(deadlineOf(taxYear - 1), 1), endDate: deadlineOf(taxYear) };
}

/**
 * The Monday after the year's default deadline when that falls on a Saturday
 * or Sunday, else null (decision 4). It knows no public holidays and never
 * moves a deadline itself.
 */
export function weekendSuggestion(defaults: PlanDeadlineDefaults, taxYear: number): string | null {
  const deadline = defaultDeadline(defaults, taxYear);
  const weekday = new Date(utcOf(deadline)).getUTCDay();
  if (weekday === 6) return addDays(deadline, 2);
  if (weekday === 0) return addDays(deadline, 1);
  return null;
}

/**
 * The days from `today` to the window's last day when `today` is inside the
 * window's last two months (spec section 7), 0 on the day itself; else null.
 */
export function daysUntilWindowEnds(
  window: { startDate: string; endDate: string },
  today: string,
): number | null {
  if (today < window.startDate || today > window.endDate) return null;
  const [year, month, day] = window.endDate.split('-').map(Number);
  const index = year * 12 + (month - 1) - ENDING_SOON_MONTHS;
  const soonYear = Math.floor(index / 12);
  const soonMonth = (index % 12) + 1;
  const soonFrom = ymd(soonYear, soonMonth, Math.min(day, daysInMonth(soonYear, soonMonth)));
  if (today < soonFrom) return null;
  return Math.round((utcOf(window.endDate) - utcOf(today)) / DAY_MS);
}

/** How many years before its first listed one a plan offers for entering figures. */
const OTHER_YEARS_BACK = 30;

/** The plan year after `currentYear`, whose limit can be entered early; null past the last one allowed. */
export function nextPlanYear(currentYear: number): number | null {
  return currentYear < RETIREMENT_PLAN_MAX_TAX_YEAR ? currentYear + 1 : null;
}

/**
 * The plan years before the current one that a card does not list, newest
 * first: where the room from before the first contribution is entered.
 */
export function earlierPlanYears(listed: readonly number[], currentYear: number): number[] {
  const first = Math.max(Math.min(currentYear, ...listed) - OTHER_YEARS_BACK, RETIREMENT_PLAN_MIN_TAX_YEAR);
  const last = currentYear - 1;
  return Array.from({ length: Math.max(last - first + 1, 0) }, (_, index) => last - index).filter((year) => !listed.includes(year));
}
