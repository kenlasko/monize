import { addDaysYMD } from "../common/date-utils";
import { daysInMonth, formatYMD } from "../common/ymd-calendar";
import type { TaxYearRange } from "./dto/tax-summary.dto";

/**
 * A stored start month (1-12) or day (1-31), or `fallback` when it is absent
 * or out of range; the columns' CHECKs hold the range in the database.
 */
function startPart(
  value: number | null | undefined,
  max: number,
  fallback: number,
): number {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= max
    ? value
    : fallback;
}

/** The first day of the tax year that starts in `year`, the day clamped. */
function startOf(year: number, month: number, day: number): string {
  return formatYMD(year, month, Math.min(day, daysInMonth(year, month)));
}

/**
 * Tax year `year` for a year starting on `startMonth` / `startDay`
 * (docs/future-plans/category-tax-groups.md section 4): from that date in
 * `year` up to the day before it in `year + 1`. The day is clamped to each
 * month's length on its own year, so a year starting 29 February starts on
 * the 28th in a common year and still ends the day before the next start.
 */
export function taxYearRange(
  year: number,
  startMonth?: number | null,
  startDay?: number | null,
): TaxYearRange {
  const month = startPart(startMonth, 12, 1);
  const day = startPart(startDay, 31, 1);
  const calendar = month === 1 && day === 1;
  return {
    year,
    label: calendar ? String(year) : `${year}-${year + 1}`,
    startDate: startOf(year, month, day),
    endDate: addDaysYMD(startOf(year + 1, month, day), -1),
  };
}

/**
 * The tax year `todayYmd` falls in, for a year starting on `startMonth` /
 * `startDay`: its calendar year once that year's start (the day clamped) has
 * come, else the year before. A year starting 6 April holds 5 April 2027 in
 * tax year 2026. The frontend's `currentTaxYear` (`frontend/src/lib/tax-summary.ts`)
 * answers the same for the report's picker.
 */
export function currentTaxYear(
  todayYmd: string,
  startMonth?: number | null,
  startDay?: number | null,
): number {
  const year = Number(todayYmd.slice(0, 4));
  const start = startOf(
    year,
    startPart(startMonth, 12, 1),
    startPart(startDay, 31, 1),
  );
  return todayYmd >= start ? year : year - 1;
}
