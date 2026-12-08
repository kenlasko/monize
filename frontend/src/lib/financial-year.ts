/**
 * Financial (tax) year arithmetic on `YYYY-MM-DD` strings. Mirrors
 * `backend/src/common/financial-year.util.ts`: a financial year opens on the
 * first day of the user's `financialYearStartMonth` and is named by the
 * calendar year it ends in, so with a July start FY2026 is 2025-07-01 to
 * 2026-06-30, and with a January start it is the calendar year.
 */

/** July, the Australian financial year; the column default. */
export const DEFAULT_FINANCIAL_YEAR_START_MONTH = 7;

/** A stored start month, or the default when it is missing or not 1-12. */
export function normalizeFinancialYearStartMonth(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 12
    ? value
    : DEFAULT_FINANCIAL_YEAR_START_MONTH;
}

/** The financial year a `YYYY-MM-DD` date falls in. */
export function financialYearOf(ymd: string, startMonth: number): number {
  const month = normalizeFinancialYearStartMonth(startMonth);
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(5, 7));
  return month !== 1 && m >= month ? y + 1 : y;
}

/** True when the financial year is the calendar year (a January start). */
export function isCalendarFinancialYear(startMonth: number): boolean {
  return normalizeFinancialYearStartMonth(startMonth) === 1;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const pad4 = (n: number) => String(n).padStart(4, '0');

/**
 * The first and last day of financial year `fy`, `YYYY-MM-DD`. Integer
 * arithmetic on the civil calendar, never a `Date` in the browser's zone.
 */
export function financialYearRange(fy: number, startMonth: number): { start: string; end: string } {
  const month = normalizeFinancialYearStartMonth(startMonth);
  if (month === 1) return { start: `${pad4(fy)}-01-01`, end: `${pad4(fy)}-12-31` };
  const endMonth = month - 1;
  // Day 0 of the next month is the last day of `endMonth` (UTC, so no zone shift).
  const lastDay = new Date(Date.UTC(fy, endMonth, 0)).getUTCDate();
  return {
    start: `${pad4(fy - 1)}-${pad2(month)}-01`,
    end: `${pad4(fy)}-${pad2(endMonth)}-${pad2(lastDay)}`,
  };
}

/**
 * The opening day of the financial year `today` falls in: the start of a
 * financial-year-to-date (FYTD) window.
 */
export function financialYearStart(today: string, startMonth: number): string {
  return financialYearRange(financialYearOf(today, startMonth), startMonth).start;
}
