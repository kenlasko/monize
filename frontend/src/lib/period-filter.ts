import { TIME_PERIOD_OPTIONS, resolveTimePeriod, type TimePeriod } from '@/lib/time-periods';

/**
 * A date filter: a named period, which follows the calendar, or dates of the
 * reader's own. A named period's dates are worked out against today on every
 * read (`withResolvedDates`), so "This month" saved in November does not list
 * November in December.
 */
export interface PeriodFilter {
  timePeriod?: string;
  startDate?: string;
  endDate?: string;
}

export type WeekStart = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const PERIODS = new Set<string>(TIME_PERIOD_OPTIONS.map((o) => o.value));

/** Whether the dates come from a period's name and not from the reader. */
export function isNamedPeriod(timePeriod: string | undefined): timePeriod is TimePeriod {
  return !!timePeriod && timePeriod !== 'custom' && PERIODS.has(timePeriod);
}

/** Whether the dates narrow anything, also before a named period's are resolved. */
export function hasDates({ timePeriod, startDate, endDate }: PeriodFilter): boolean {
  return isNamedPeriod(timePeriod) ? timePeriod !== 'all_dates' : !!(startDate || endDate);
}

/** The period a link or a saved filter names; dates without one are custom. */
export function readPeriod(period: string, startDate: string, endDate: string): string {
  if (isNamedPeriod(period)) return period;
  return startDate || endDate ? 'custom' : '';
}

/** The filter with a named period's dates resolved against `today`. */
export function withResolvedDates<T extends PeriodFilter>(
  filter: T,
  weekStartsOn: WeekStart,
  today: string,
): T {
  if (!isNamedPeriod(filter.timePeriod)) return filter;
  const { startDate, endDate } = resolveTimePeriod(filter.timePeriod, weekStartsOn, today);
  return startDate === filter.startDate && endDate === filter.endDate
    ? filter
    : { ...filter, startDate, endDate };
}
