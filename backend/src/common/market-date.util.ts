import { todayYMD } from "./date-utils";

/**
 * The date the *market* is read at, for a report asked about `asOfDate`.
 *
 * The ledger runs ahead -- a transaction can be dated next year -- but prices
 * and rates cannot, so a future `asOfDate` is clamped to today, which is the
 * same thing `ExchangeRateService.getRateForDate` does and for the same reason:
 * today's figure is the best available estimate of a day that has not happened.
 *
 * Without the clamp the staleness bound refuses its own inputs. `closeAt` and
 * `resolveFxRate` ask how old an observation is *relative to the date being
 * priced*, so a report dated a year out would find today's close 365 days stale
 * and call every position unpriced -- and the bounded query would not even
 * return it.
 */
export function marketDateFor(asOfDate: string): string {
  const today = todayYMD();
  return asOfDate > today ? today : asOfDate;
}
