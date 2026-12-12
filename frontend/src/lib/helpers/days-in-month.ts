/** The number of days in `month` (1-12) of `year`, counted in UTC so no time zone shifts it. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
