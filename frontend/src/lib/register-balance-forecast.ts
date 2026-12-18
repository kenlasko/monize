import type { BalanceForecastState } from '@/components/accounts/shared/balance-forecast-state';
import type { DailyBalancePoint } from './balance-history';
import { daysBetweenYmd } from './bank-sync-link-defaults';

/** The longest horizon `GET /accounts/:id/balance-forecast` projects (its own cap). */
export const REGISTER_FORECAST_MAX_DAYS = 730;

/**
 * How many days the Transactions page asks the balance forecast to cover, or
 * `null` when the register's range does not reach past today and there is
 * nothing to project.
 *
 * One day of slack over the gap between the reader's today and the end date:
 * the server counts its horizon from its own today, which can be a day behind
 * the reader's, and the points past the end date are dropped by
 * `spliceRegisterForecast` anyway. Capped at the endpoint's own maximum; a
 * range further out than that draws the projection as far as the server goes.
 */
export function registerForecastHorizon(endDate: string, today: string): number | null {
  if (!endDate || endDate <= today) return null;
  const days = daysBetweenYmd(today, endDate);
  if (days === null || days <= 0) return null;
  return Math.min(days + 1, REGISTER_FORECAST_MAX_DAYS);
}

/**
 * The Balance History series for one account whose range runs past today:
 * the recorded balances up to the forecast's anchor (today), then the
 * server's projection after it, which applies the posted future-dated rows
 * AND the scheduled occurrences from Bills & Deposits (issue #3131).
 *
 * The recorded series alone carries only the posted rows past today, so the
 * line after the chart's "Projected" divider ignored every bill. The two
 * cannot be added together either: the forecast already includes those posted
 * rows. History therefore stops at the anchor and the forecast owns every day
 * after it, exactly as the account detail page draws it.
 *
 * The forecast's own points fall only on today and the days a delta lands,
 * so the projected stretch is drawn on every day the recorded series has
 * there, plus the range's own first and last day, each at the forecast's
 * balance as of that day (the last point on or before it). A range that
 * starts after today, or runs on past the last bill, keeps its full width.
 * Nothing is drawn past the forecast's reach (`REGISTER_FORECAST_MAX_DAYS`).
 *
 * A withheld or failed forecast has no points, and then the series stops at
 * today: a forward line built from the posted rows alone is the projection
 * that ignores a bill, under the same "Projected" label. The page says why
 * with `BalanceForecastUnavailable`.
 */
export function spliceRegisterForecast(
  history: ReadonlyArray<DailyBalancePoint>,
  forecast: BalanceForecastState,
  today: string,
  startDate: string,
  endDate: string,
): DailyBalancePoint[] {
  // The forecast's first point is the server's today, carrying today's
  // recorded balance; without one, the reader's today is the boundary.
  const points = forecast.points;
  const anchor = points[0]?.date ?? today;
  const head = history.filter((point) => point.date <= anchor);
  if (points.length === 0) return head;

  const projected = (date: string) => {
    if (date <= anchor) return false;
    if (startDate && date < startDate) return false;
    if (endDate && date > endDate) return false;
    const reach = daysBetweenYmd(anchor, date);
    return reach !== null && reach <= REGISTER_FORECAST_MAX_DAYS;
  };
  const dates = [
    ...new Set(
      [...history.map((point) => point.date), ...points.map((point) => point.date), startDate, endDate].filter(
        (date) => !!date && projected(date),
      ),
    ),
  ].sort();

  // A step through the forecast: each day takes the last point on or before it.
  let next = 0;
  let balance = points[0].balance;
  const tail = dates.map((date) => {
    while (next < points.length && points[next].date <= date) {
      balance = points[next].balance;
      next += 1;
    }
    return { date, balance };
  });
  return [...head, ...tail];
}
