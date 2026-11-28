import { BadRequestException } from "@nestjs/common";
import { tr } from "../i18n/translate";
import {
  YEAR_OVER_YEAR_MIN_YEAR,
  type YearOverYearQueryDto,
} from "./dto/year-over-year-query.dto";

/** The years a Year Over Year report covers; `startYear` null is All Time. */
export interface YearOverYearWindow {
  startYear: number | null;
  endYear: number;
}

const DEFAULT_YEARS = 2;
const MAX_YEARS_TO_COMPARE = 10;

/**
 * The window a Year Over Year request asks for. `allTime` wins, then an
 * explicit `startYear`, then `yearsToCompare` counted back from `endYear`
 * (read leniently, as it always has been: anything unreadable is 2, and it is
 * held to 1-10). A start after the end is refused rather than answered empty.
 */
export function resolveYearOverYearWindow(
  query: YearOverYearQueryDto,
  currentYear: number,
): YearOverYearWindow {
  const endYear = query.endYear ?? currentYear;
  if (query.allTime) return { startYear: null, endYear };

  let startYear: number;
  if (query.startYear !== undefined) {
    startYear = query.startYear;
  } else {
    const parsed = parseInt(query.yearsToCompare ?? "", 10) || DEFAULT_YEARS;
    const years = Math.min(Math.max(parsed, 1), MAX_YEARS_TO_COMPARE);
    startYear = Math.max(endYear - years + 1, YEAR_OVER_YEAR_MIN_YEAR);
  }

  if (startYear > endYear) {
    throw new BadRequestException(
      tr(
        "errors.reports.yearRangeReversed",
        `The start year ${startYear} is after the end year ${endYear}`,
        { startYear, endYear },
      ),
    );
  }
  return { startYear, endYear };
}
