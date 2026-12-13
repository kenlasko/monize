import { formatMonthKey } from "../common/date-utils";

/** The breakdown's column width: one calendar month or one calendar year. */
export type BreakdownPeriod = "month" | "year";

/** What the breakdown can be narrowed by; every field absent is today's report. */
export interface MonthlyCategoryBreakdownOptions {
  accountIds?: string[];
  period?: BreakdownPeriod;
  /**
   * Keep only the rows whose own `tagKey:*` tags include `tagValue`
   * (`docs/specs/report-tag-key-breakdown.md` section 11.5.1). Both or neither:
   * the DTO refuses one alone, and one alone filters nothing here.
   */
  tagKey?: string;
  tagValue?: string;
}

/**
 * Every `YYYY-MM` month from `startDate`'s to `endDate`'s, both included.
 */
export function windowMonths(startDate: string, endDate: string): string[] {
  const months: string[] = [];
  let year = Number(startDate.slice(0, 4));
  let month = Number(startDate.slice(5, 7));
  const last = endDate.slice(0, 7);
  for (
    let key = formatMonthKey(year, month);
    key <= last;
    key = formatMonthKey(year, month)
  ) {
    months.push(key);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/**
 * The columns of a breakdown filtered to one tag value
 * (`docs/specs/report-tag-key-breakdown.md` section 11.5.1): every column of
 * the window, so a month no matching row falls in reads 0 and an average
 * divides by the window, not by the months a matching row happens to fall in.
 * A column that lost a row to a missing rate is left out unless a converted row
 * already put it in: unknown is never 0 (INV-FX-001), the same as unfiltered.
 */
export function addWindowColumns(
  monthSet: Set<string>,
  gapColumns: ReadonlySet<string>,
  startDate: string,
  endDate: string,
  columnOf: (month: string) => string,
): void {
  for (const month of windowMonths(startDate, endDate)) {
    const column = columnOf(month);
    if (!gapColumns.has(column)) monthSet.add(column);
  }
}
