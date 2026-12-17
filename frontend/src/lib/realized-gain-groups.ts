import type { ConvertedTotal } from '@/lib/currency-total';
import { pageSum } from '@/lib/page-total';
import { selectGranularity } from '@/lib/chart-buckets';
import type { RealizedGainEntry } from '@/types/investment';

/**
 * The Realized Gains report's summary rows: the sales grouped by security, or
 * by the month or year they were made in (issue #3097).
 */
export type RealizedGainGrouping = 'security' | 'date';
export type RealizedGainPeriod = 'month' | 'year';

export type RealizedGainField = 'proceeds' | 'costBasis' | 'realizedGain';

/** One summary row: a security, or a month ('2025-03') or year ('2025'). */
export interface RealizedGainGroup {
  /** Stable, sortable id: the symbol, or the period key. */
  key: string;
  /** The security's name; empty for a period. */
  name: string;
  totalProceeds: number;
  totalCostBasis: number;
  realizedGain: number;
  /** The three figures' exact sums, which the grand totals fold. */
  sums: { proceeds: ConvertedTotal; costBasis: ConvertedTotal; realizedGain: ConvertedTotal };
  transactionCount: number;
  /** Sales of unknown cost, left out of the figures above, which are then a subtotal. */
  unknownCount: number;
  /**
   * What the row's figures leave out: its sales of unknown cost and those a
   * side of which had no rate, with the currencies to add. Non-empty marks
   * the row's figures as a subtotal (spec rule 7).
   */
  gap: ConvertedTotal;
}

export interface GroupRealizedGainsOptions {
  /** The row an entry belongs to, and the name that row carries. */
  keyOf: (entry: RealizedGainEntry) => { key: string; name: string };
  /** The entry's figure in the display currency; `null` when it has no rate. */
  toDisplay: (entry: RealizedGainEntry, field: RealizedGainField) => number | null;
  /** The display currency's decimal places, each row's sums are read at. */
  places: number;
  /** The currency named missing when the server names no rate pair. */
  fallbackCurrency: string;
}

/** The period an ISO 'YYYY-MM-DD' sale date falls in. */
export function periodKeyFor(date: string, period: RealizedGainPeriod): string {
  return period === 'year' ? date.slice(0, 4) : date.slice(0, 7);
}

/**
 * Month or year for the sales' dates, by the Transactions page's rule
 * (`selectGranularity`): a span that fits the chart in months stays monthly,
 * anything longer collapses to years, as this report offers no quarters.
 */
export function defaultRealizedGainPeriod(dates: readonly string[]): RealizedGainPeriod {
  const months = dates.map((date) => periodKeyFor(date, 'month'));
  return selectGranularity(months) === 'month' ? 'month' : 'year';
}

/**
 * Every period from the earliest key to the latest, so a chart over time is
 * spaced by elapsed time rather than by the periods that happened to have a
 * sale. Empty when there are no keys.
 */
export function periodRange(keys: readonly string[], period: RealizedGainPeriod): string[] {
  if (keys.length === 0) return [];
  const sorted = [...keys].sort();
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (period === 'year') {
    const out: string[] = [];
    for (let year = Number(first); year <= Number(last); year++) out.push(String(year));
    return out;
  }
  const out: string[] = [];
  let [year, month] = first.split('-').map(Number);
  const [lastYear, lastMonth] = last.split('-').map(Number);
  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    out.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return out;
}

/**
 * The sales grouped into summary rows. Each row's figures are the exact sum
 * of its sales' own, read once at `places`; a sale of unknown cost or with a
 * side that had no rate is left out of them and counted in the row's `gap`
 * (`docs/specs/report-rounding-and-aggregation.md` section 7).
 */
export function groupRealizedGains(
  entries: readonly RealizedGainEntry[],
  { keyOf, toDisplay, places, fallbackCurrency }: GroupRealizedGainsOptions,
): RealizedGainGroup[] {
  const map = new Map<
    string,
    {
      name: string;
      proceeds: number[];
      costBasis: number[];
      realizedGain: number[];
      transactionCount: number;
      unknownCount: number;
      missing: Set<string>;
      noRateCount: number;
    }
  >();

  for (const entry of entries) {
    const { key, name } = keyOf(entry);
    let bucket = map.get(key);
    if (!bucket) {
      bucket = {
        name,
        proceeds: [],
        costBasis: [],
        realizedGain: [],
        transactionCount: 0,
        unknownCount: 0,
        missing: new Set<string>(),
        noRateCount: 0,
      };
      map.set(key, bucket);
    }

    // Shares of unknown cost: the gain is unknown, never proceeds against 0.
    if (entry.costBasis === null || entry.realizedGain === null) {
      bucket.unknownCount += 1;
      continue;
    }
    const proceeds = toDisplay(entry, 'proceeds');
    const costBasis = toDisplay(entry, 'costBasis');
    const realizedGain = toDisplay(entry, 'realizedGain');
    // A gain is proceeds minus basis: if either side cannot be converted the
    // gain is unknown, and adding the half that converted would report a
    // profit or loss that never happened.
    if (proceeds === null || costBasis === null || realizedGain === null) {
      // The pair the server could not resolve names the currency to add; a
      // backend that names none falls back to the holding account's.
      const pairs = entry.inReportingCurrency?.missingRatePairs ?? [];
      const currencies =
        pairs.length > 0
          ? pairs.map((pair) => pair.split('->')[0])
          : [entry.accountCurrencyCode || fallbackCurrency];
      for (const currency of currencies) bucket.missing.add(currency);
      bucket.noRateCount += 1;
      continue;
    }
    bucket.proceeds.push(proceeds);
    bucket.costBasis.push(costBasis);
    bucket.realizedGain.push(realizedGain);
    bucket.transactionCount += 1;
  }

  return Array.from(map.entries()).map(([key, bucket]) => {
    const sums = {
      proceeds: pageSum(bucket.proceeds, places),
      costBasis: pageSum(bucket.costBasis, places),
      realizedGain: pageSum(bucket.realizedGain, places),
    };
    return {
      key,
      name: bucket.name,
      totalProceeds: sums.proceeds.value,
      totalCostBasis: sums.costBasis.value,
      realizedGain: sums.realizedGain.value,
      sums,
      transactionCount: bucket.transactionCount,
      unknownCount: bucket.unknownCount,
      gap: {
        value: 0,
        missingCurrencies: [...bucket.missing],
        excludedCount: bucket.noRateCount + bucket.unknownCount,
      },
    };
  });
}
