import { daysBetween } from "../common/time-series/price-boundary.util";

/**
 * Whether a provider's daily bars belong to another instrument than the one a
 * file's own prices describe (issue #3517). A symbol imported with no exchange
 * is looked up bare, and the bare symbol can be a different company's in the
 * same currency, which no currency check can see.
 */

/** A close and the `YYYY-MM-DD` day it is for. */
export interface DatedClose {
  readonly date: string;
  readonly close: number;
}

/** Recent file prices compared, newest first (at most one per month when possible). */
const COMPARED_PRICES = 12;
/** Fewer than this and there is no telling a wrong listing from a bad price. */
const MIN_COMPARED_PRICES = 3;
/** A month-end price can fall on a weekend or a holiday: the last bar counts. */
const MAX_BAR_AGE_DAYS = 7;
/** Every compared price has to be at least this many times off. */
const MISMATCH_FACTOR = 2;
/**
 * A split scales every earlier bar by one constant, so ratios within this
 * spread of each other belong to the same plateau.
 */
const CONSTANT_RATIO_SPREAD = 1.05;

function isConstantPlateau(values: readonly number[]): boolean {
  if (values.length < 2) return false;
  return Math.max(...values) / Math.min(...values) <= CONSTANT_RATIO_SPREAD;
}

/**
 * True when `chronological` ratios fit one constant plateau, or two contiguous
 * constant plateaus of at least 2 points each (e.g. a split inside the window
 * plus another after it).
 */
function fitsSplitPlateaus(chronological: readonly number[]): boolean {
  if (isConstantPlateau(chronological)) return true;
  for (let cut = 2; cut <= chronological.length - 2; cut++) {
    if (
      isConstantPlateau(chronological.slice(0, cut)) &&
      isConstantPlateau(chronological.slice(cut))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Tolerates at most one isolated noisy/stale file price so a single outlier
 * never rejects a real listing.
 */
function looksLikeSplitsOrNoise(chronological: readonly number[]): boolean {
  if (fitsSplitPlateaus(chronological)) return true;
  for (let skip = 0; skip < chronological.length; skip++) {
    const without = chronological.filter((_, index) => index !== skip);
    if (fitsSplitPlateaus(without)) return true;
  }
  return false;
}

/**
 * Samples at most one matched price per calendar month (newest first) so daily
 * price histories span a full year instead of 2.5 weeks. Falls back to all
 * matched prices when fewer than `MIN_COMPARED_PRICES` distinct months exist.
 */
function sampleAcrossTime(
  matched: readonly { date: string; ratio: number }[],
): readonly { date: string; ratio: number }[] {
  const seenMonths = new Set<string>();
  const monthly: { date: string; ratio: number }[] = [];
  for (const item of matched) {
    const month = item.date.slice(0, 7);
    if (seenMonths.has(month)) continue;
    seenMonths.add(month);
    monthly.push(item);
    if (monthly.length === COMPARED_PRICES) break;
  }
  return monthly.length >= MIN_COMPARED_PRICES
    ? monthly
    : matched.slice(0, COMPARED_PRICES);
}

/**
 * True when every sampled file price is at least `MISMATCH_FACTOR` away from
 * the provider's close for its day and the ratios cannot be explained by splits
 * (up to two constant plateaus) or a single isolated outlier. False whenever
 * that cannot be shown, so a doubt never withholds a price.
 */
export function isAnotherListing(
  filePrices: readonly DatedClose[],
  bars: readonly DatedClose[],
): boolean {
  const ordered = [...bars]
    .filter((bar) => bar.close > 0)
    .sort((a, b) => b.date.localeCompare(a.date));
  const matched = [...filePrices]
    .filter((price) => price.close > 0)
    .sort((a, b) => b.date.localeCompare(a.date))
    .flatMap((price) => {
      const bar = ordered.find((candidate) => candidate.date <= price.date);
      return bar !== undefined &&
        daysBetween(bar.date, price.date) <= MAX_BAR_AGE_DAYS
        ? [{ date: price.date, ratio: bar.close / price.close }]
        : [];
    });
  const sampled = sampleAcrossTime(matched);
  if (sampled.length < MIN_COMPARED_PRICES) {
    return false;
  }
  const chronological = [...sampled].reverse().map((item) => item.ratio);
  const allFarOff = chronological.every(
    (ratio) => ratio >= MISMATCH_FACTOR || ratio <= 1 / MISMATCH_FACTOR,
  );
  return allFarOff && !looksLikeSplitsOrNoise(chronological);
}
