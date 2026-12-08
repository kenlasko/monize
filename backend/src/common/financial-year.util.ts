import { addDaysYMD } from "./date-utils";

/**
 * Month (1-12) a financial year starts when the user has not chosen one:
 * July, the Australian financial year. Mirrors the column default on
 * `user_preferences.financial_year_start_month`.
 */
export const DEFAULT_FINANCIAL_YEAR_START_MONTH = 7;

/** A stored or requested start month, or the default when it is not 1-12. */
export function normalizeFinancialYearStartMonth(value: unknown): number {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 12
    ? value
    : DEFAULT_FINANCIAL_YEAR_START_MONTH;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const pad4 = (n: number) => String(n).padStart(4, "0");

/**
 * The first and last day of financial year `fy`. A financial year is named by
 * the calendar year it ends in, so with a July start FY2026 is 2025-07-01 to
 * 2026-06-30, and with a January start it is the calendar year 2026.
 */
export function financialYearRange(
  fy: number,
  startMonth: number,
): { startDate: string; endDate: string } {
  const month = normalizeFinancialYearStartMonth(startMonth);
  if (month === 1) {
    return { startDate: `${pad4(fy)}-01-01`, endDate: `${pad4(fy)}-12-31` };
  }
  const startDate = `${pad4(fy - 1)}-${pad2(month)}-01`;
  const nextStart = `${pad4(fy)}-${pad2(month)}-01`;
  return { startDate, endDate: addDaysYMD(nextStart, -1) };
}

/** The financial year a `YYYY-MM-DD` date falls in. */
export function financialYearOf(ymd: string, startMonth: number): number {
  const month = normalizeFinancialYearStartMonth(startMonth);
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(5, 7));
  return month !== 1 && m >= month ? y + 1 : y;
}
