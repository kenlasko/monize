import { addDaysYMD } from "../../common/date-utils";

/**
 * Weekday rules the fiat adapters share: neither stores a Saturday or Sunday
 * row (`docs/specs/frankfurter-v2-provider.md` decision 3,
 * `docs/specs/euro-legacy-fixed-rates.md` decision 5). A `YYYY-MM-DD` carries
 * no zone, so the day of the week is read in UTC.
 */

/** Saturday or Sunday. */
export function isWeekend(ymd: string): boolean {
  const [y, m, d] = ymd.split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 || day === 6;
}

/** The Friday before a Saturday or Sunday. */
export function fridayBefore(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDaysYMD(ymd, day === 0 ? -2 : -1);
}

/** The date itself on a weekday, the Friday before it on a weekend. */
export function weekdayOnOrBefore(ymd: string): string {
  return isWeekend(ymd) ? fridayBefore(ymd) : ymd;
}
