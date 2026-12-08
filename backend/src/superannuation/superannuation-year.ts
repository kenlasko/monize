/**
 * Australian superannuation years (docs/specs/superannuation.md section 4).
 *
 * Contribution caps are set by law for the year 1 July to 30 June, so this
 * span is fixed and is not the owner's financial-year preference: a
 * reader whose own reporting year starts elsewhere still has their caps
 * measured over July to June. A year is named by the calendar year it ends
 * in, as the ATO names "2026-27" (ending 30 June 2027) 2027.
 */

/** The month (1-12) a superannuation year starts in. */
const SUPER_YEAR_START_MONTH = 7;

export interface SuperannuationYear {
  /** The calendar year the superannuation year ends in. */
  financialYear: number;
  /** First day, `YYYY-MM-DD`. */
  startDate: string;
  /** Last day, `YYYY-MM-DD`. */
  endDate: string;
}

/** The span of the superannuation year ending in `financialYear`. */
export function superannuationYear(financialYear: number): SuperannuationYear {
  return {
    financialYear,
    startDate: `${financialYear - 1}-07-01`,
    endDate: `${financialYear}-06-30`,
  };
}

/** The superannuation year that holds `ymd` (`YYYY-MM-DD`). */
export function superannuationYearOf(ymd: string): number {
  const [year, month] = ymd.split("-").map(Number);
  return month >= SUPER_YEAR_START_MONTH ? year + 1 : year;
}
