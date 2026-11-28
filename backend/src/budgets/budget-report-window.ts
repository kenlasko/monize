import { BadRequestException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { getMonthEndYMD, todayYMD } from "../common/date-utils";
import { tr } from "../i18n/translate";
import { Budget } from "./entities/budget.entity";
import { BudgetPeriod } from "./entities/budget-period.entity";

/**
 * The widest window, in calendar months, a budget report answers. It is a work
 * bound, not a display preference: the trend and savings reads walk every month
 * of the window, so an unbounded one is a cheap request that is expensive to
 * answer. A hundred years is far past any budget's history.
 */
export const MAX_BUDGET_REPORT_MONTHS = 1200;

/** `YYYY-MM` with a year from 1900 to 2100: the shape `startMonth`/`endMonth` take. */
export const BUDGET_REPORT_MONTH_PATTERN =
  /^(19\d{2}|20\d{2}|2100)-(0[1-9]|1[0-2])$/;

/** The calendar window a request names, before it is resolved against a budget. */
export interface BudgetReportMonthsQuery {
  /** First month, `YYYY-MM`. Absent: from the budget's first month (All Time). */
  startMonth?: string;
  /** Last month, `YYYY-MM`. Absent: the current month. */
  endMonth?: string;
}

/** A resolved, inclusive window of whole calendar months. */
export interface BudgetReportWindow {
  startMonth: string;
  endMonth: string;
}

/** Whether a request names a window at all, rather than the `months` form. */
export function namesReportWindow(
  query: BudgetReportMonthsQuery | undefined,
): query is BudgetReportMonthsQuery {
  return (
    query !== undefined &&
    (query.startMonth !== undefined || query.endMonth !== undefined)
  );
}

function monthParts(month: string): [number, number] {
  return [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
}

/** `month` moved by `delta` calendar months, integer arithmetic only. */
export function shiftMonthKey(month: string, delta: number): string {
  const [y, m] = monthParts(month);
  const index = y * 12 + (m - 1) + delta;
  const year = Math.floor(index / 12);
  const mm = index - year * 12 + 1;
  return `${String(year).padStart(4, "0")}-${String(mm).padStart(2, "0")}`;
}

/** Inclusive count of calendar months from `start` to `end`; 1 when equal. */
export function monthSpan(start: string, end: string): number {
  const [sy, sm] = monthParts(start);
  const [ey, em] = monthParts(end);
  return (ey - sy) * 12 + (em - sm) + 1;
}

/** Every month of the window, in calendar order. */
export function windowMonthKeys(window: BudgetReportWindow): string[] {
  const count = monthSpan(window.startMonth, window.endMonth);
  return Array.from({ length: Math.max(0, count) }, (_, i) =>
    shiftMonthKey(window.startMonth, i),
  );
}

/** The month holding today, in the request's timezone (`todayYMD`). */
export function currentMonthKey(): string {
  return todayYMD().slice(0, 7);
}

/** The `months` form: the `months` calendar months ending with the current one. */
export function trailingWindow(months: number): BudgetReportWindow {
  const endMonth = currentMonthKey();
  return { startMonth: shiftMonthKey(endMonth, -(months - 1)), endMonth };
}

/** The window's first day, `YYYY-MM-01`. */
export function windowStartYMD(window: BudgetReportWindow): string {
  return `${window.startMonth}-01`;
}

/** The window's last day: the end of its last month. */
export function windowEndYMD(window: BudgetReportWindow): string {
  const [y, m] = monthParts(window.endMonth);
  return getMonthEndYMD(y, m);
}

/** Whether the period starting on `periodStart` (YYYY-MM-DD) falls in the window. */
export function periodInWindow(
  periodStart: string,
  window: BudgetReportWindow,
): boolean {
  const month = periodStart.slice(0, 7);
  return month >= window.startMonth && month <= window.endMonth;
}

/** Whether the window is exactly the current month, the budget page's own period. */
export function isCurrentMonthWindow(window: BudgetReportWindow): boolean {
  const current = currentMonthKey();
  return window.startMonth === current && window.endMonth === current;
}

/**
 * The budget's first month: the earlier of its own start and its earliest
 * stored period. All Time starts here, since no month before it was budgeted;
 * reading the earliest transaction instead would invent a plan for months the
 * budget never covered.
 */
async function budgetFirstMonth(
  dataSource: DataSource,
  budget: Pick<Budget, "id" | "periodStart">,
): Promise<string> {
  const earliest = await withScopedDb(dataSource, (m) =>
    m.getRepository(BudgetPeriod).findOne({
      where: { budgetId: budget.id },
      order: { periodStart: "ASC" },
    }),
  );
  const own = budget.periodStart ? budget.periodStart.slice(0, 7) : null;
  const stored = earliest?.periodStart
    ? String(earliest.periodStart).slice(0, 7)
    : null;
  if (own && stored) return own < stored ? own : stored;
  return own ?? stored ?? currentMonthKey();
}

/**
 * A request's window resolved against `budget`. The end defaults to the
 * current month; an absent start is All Time, from the budget's first month,
 * capped at `MAX_BUDGET_REPORT_MONTHS` back from the end and never after it.
 * An explicit start after the end is refused here as well as in the DTO, for a
 * caller that does not pass through it.
 */
export async function resolveBudgetReportWindow(
  dataSource: DataSource,
  budget: Pick<Budget, "id" | "periodStart">,
  query: BudgetReportMonthsQuery,
): Promise<BudgetReportWindow> {
  const endMonth = query.endMonth ?? currentMonthKey();
  if (query.startMonth !== undefined) {
    if (query.startMonth > endMonth) {
      throw new BadRequestException(
        tr(
          "errors.params.onOrBefore",
          `The value of "startMonth" must be on or before "endMonth"`,
          { param: "startMonth", other: "endMonth" },
        ),
      );
    }
    const floor = shiftMonthKey(endMonth, -(MAX_BUDGET_REPORT_MONTHS - 1));
    return {
      startMonth: query.startMonth < floor ? floor : query.startMonth,
      endMonth,
    };
  }
  const first = await budgetFirstMonth(dataSource, budget);
  const floor = shiftMonthKey(endMonth, -(MAX_BUDGET_REPORT_MONTHS - 1));
  let startMonth = first < floor ? floor : first;
  if (startMonth > endMonth) startMonth = endMonth;
  return { startMonth, endMonth };
}
