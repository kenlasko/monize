import { roundFxRate } from "../common/fx-entry.util";
import type { FxRateResolution } from "../common/time-series/fx-rate-resolver";

/**
 * The rate that takes one investment row's amount into a target currency, by
 * the rule INV-FX-002 sets: the row's OWN rate first, the one its cash leg
 * settled at, carried onward at the market rate on the row's date when its
 * settlement currency is not the target; the market rate on the row's date for
 * the whole pair otherwise (INV-FX-001). Never today's rate for a past row
 * (issue #2106), never 1 for a pair with no rate.
 *
 * `rateOn` answers the market rate for a pair on a date, or `null`.
 */

/**
 * Which rate a row is converted at, as a value the response can carry.
 *
 * `transaction` -- the row's own stored rate did the conversion (possibly
 * carried onward from its settlement currency at the market rate). `market` --
 * the row carries no usable rate of its own, so the rate that stood on its
 * trade date was used. `null` -- the row was not converted at all: it is
 * already in the target currency, or no rate could be found.
 */
export type InvestmentConversionBasis = "transaction" | "market" | null;

/**
 * The row's own rate, or `null` when it cannot be used.
 *
 * A stored `1` across two different currencies is the column's default rather
 * than a rate anybody struck ("rate 1 means same currency, never no rate
 * found"), so such a row is converted at the market rate instead.
 */
export function usableRowRate(
  storedRate: string | number | null,
  amountCurrency: string,
  settlementCurrency: string | null,
): number | null {
  if (storedRate === null || storedRate === undefined) return null;
  const rate = Number(storedRate);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  if (rate === 1 && amountCurrency !== settlementCurrency) return null;
  return rate;
}

/** What one row's conversion needs to know about the row. */
export interface InvestmentRowFxSource {
  /** The currency the row's amount is in: the security's, else the account's. */
  amountCurrency: string | null;
  /** Where its cash leg settled: the funding account, the linked cash, the account. */
  settlementCurrency: string | null;
  /** The row's own rate, amount currency -> settlement currency. */
  exchangeRate: string | number | null;
  /** `YYYY-MM-DD` of the trade. */
  date: string;
}

export type InvestmentRowMarketRate = (
  from: string,
  to: string,
  date: string,
) => Promise<number | null> | number | null;

export interface InvestmentRowRate {
  /** The factor taking the row's amount into the target; null when none applies. */
  rate: number | null;
  basis: InvestmentConversionBasis;
  /** The row's own rate carried onward at the market's. */
  onward: boolean;
}

/** Factors of a unit conversion, kept separate for page totals. */
export interface InvestmentRowRateParts {
  settlementMultiplier: number;
  marketMultiplier: number;
  marketDivisor: number;
}

async function resolveInvestmentRowRate<T>(
  target: string,
  row: InvestmentRowFxSource,
  rateOn: (
    from: string,
    to: string,
    date: string,
  ) => T | null | Promise<T | null>,
): Promise<{
  own: number | null;
  market: T | null;
  basis: InvestmentConversionBasis;
}> {
  const from = row.amountCurrency;
  if (from === null) return { own: null, market: null, basis: null };
  if (from === target) return { own: 1, market: null, basis: null };
  const settlement = row.settlementCurrency;
  const rowRate = usableRowRate(row.exchangeRate, from, settlement);
  if (rowRate !== null && settlement !== null) {
    if (settlement === target) {
      return { own: rowRate, market: null, basis: "transaction" };
    }
    const onward = await rateOn(settlement, target, row.date);
    if (onward !== null) {
      return { own: rowRate, market: onward, basis: "transaction" };
    }
    // No onward rate: the market rate for the whole pair can still answer.
  }
  const market = await rateOn(from, target, row.date);
  return { own: null, market, basis: market === null ? null : "market" };
}

function displayRate(own: number | null, market: number | null): number | null {
  if (own === null) return market;
  return market === null ? own : roundFxRate(own * market);
}

export async function investmentRowRateInto(
  target: string,
  row: InvestmentRowFxSource,
  rateOn: InvestmentRowMarketRate,
): Promise<InvestmentRowRate> {
  const { own, market, basis } = await resolveInvestmentRowRate(
    target,
    row,
    rateOn,
  );
  return {
    rate: displayRate(own, market),
    basis,
    onward: own !== null && market !== null,
  };
}

/** Keep the legacy factor and the original observations for exact folding. */
export async function investmentRowRateWithPartsInto(
  target: string,
  row: InvestmentRowFxSource,
  rateOn: (from: string, to: string, date: string) => FxRateResolution | null,
): Promise<{ rate: number | null; parts: InvestmentRowRateParts | null }> {
  const { own, market } = await resolveInvestmentRowRate(
    target,
    row,
    (from, to, date) => {
      const resolution = rateOn(from, to, date);
      return resolution?.rate != null ? resolution : null;
    },
  );
  const rate = displayRate(own, market?.rate ?? null);
  if (rate === null) return { rate, parts: null };
  // A row with no market leg (its own rate reaches the target, or the row is
  // already in it) multiplies by nothing more: identity is the known answer
  // there, not a stand-in for a rate that was not found.
  const marketLeg =
    market === null || market.rate === null
      ? { multiplier: 1, divisor: 1 }
      : market.direction === "inverse" && market.observedRate
        ? { multiplier: 1, divisor: market.observedRate }
        : { multiplier: market.rate, divisor: 1 };
  return {
    rate,
    parts: {
      settlementMultiplier: own === null ? 1 : own,
      marketMultiplier: marketLeg.multiplier,
      marketDivisor: marketLeg.divisor,
    },
  };
}
