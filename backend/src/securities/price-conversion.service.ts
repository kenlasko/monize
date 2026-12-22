import { Injectable, Logger, forwardRef, Inject } from "@nestjs/common";
import { formatDateYMD } from "../common/date-utils";
import { FxConversion } from "../common/fx-conversion";
import { fromScaledUnits } from "../common/round.util";
import {
  BOUNDARY_LAG_DAYS,
  withLeadDays,
} from "../common/time-series/price-boundary.util";
import { resolveIndexedRate } from "../common/time-series/rate-index.util";
import { CurrenciesService } from "../currencies/currencies.service";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import type { PriceConversion } from "./price-currency.util";
import {
  HistoricalPrice,
  QuoteResult,
} from "./providers/quote-provider.interface";

/** The scale of every `security_prices` price column, `NUMERIC(24,10)`. */
const PRICE_DECIMALS = 10;

/**
 * The live rates one refresh pass has asked for, so eight coins in one pair
 * cost one question. Created per pass and dropped with it.
 */
export type LiveRateMemo = Map<string, Promise<number | null>>;

/** A converted series, and the days that had no rate and were left out. */
export interface ConvertedSeries {
  readonly prices: HistoricalPrice[];
  /** `YYYY-MM-DD`, ascending. */
  readonly missingDates: string[];
}

/** Exact to the column's scale: a coin's price passes what a double product holds. */
function storedPrice(conversion: FxConversion): number {
  return fromScaledUnits(conversion.unitsAt(PRICE_DECIMALS), PRICE_DECIMALS);
}

/**
 * Converts a coin's prices from its pair's currency into the security's own
 * (`docs/specs/crypto-price-conversion.md`, INV-PRICE-002): each at the rate for
 * the price's own date, and not at all when there is none.
 *
 * Volume is dropped: a provider states a coin's volume as an amount in the
 * pair's currency, which is not a number of coins in any currency.
 */
/**
 * How old a day's newest stored rate may be before the pair's rates are asked
 * for: a long weekend's closure. An older one is a gap in what was stored, not
 * in what the market struck.
 */
const MARKET_CLOSURE_DAYS = 4;

@Injectable()
export class PriceConversionService {
  private readonly logger = new Logger(PriceConversionService.name);

  constructor(
    @Inject(forwardRef(() => ExchangeRateService))
    private readonly exchangeRates: ExchangeRateService,
    @Inject(forwardRef(() => CurrenciesService))
    private readonly currencies: CurrenciesService,
  ) {}

  /**
   * A quote in the security's currency, or null when no rate exists for its
   * date. Today's quote takes the live rate the portfolio summary values with;
   * an older one takes its own day's. A coin's day is the UTC day.
   */
  async convertQuote(
    { from, to }: PriceConversion,
    quote: QuoteResult,
    priceDate: string,
    memo: LiveRateMemo,
  ): Promise<QuoteResult | null> {
    if (quote.regularMarketPrice === undefined) return null;
    const rate =
      priceDate >= formatDateYMD(new Date())
        ? await this.liveRate(from, to, memo)
        : await this.exchangeRates.getRateForDate(from, to, priceDate);
    if (rate === null) return null;
    const convert = (value: number) =>
      storedPrice(FxConversion.multiply(value, rate));
    const optional = (value: number | undefined) =>
      value === undefined ? undefined : convert(value);
    return {
      ...quote,
      regularMarketPrice: convert(quote.regularMarketPrice),
      regularMarketOpen: optional(quote.regularMarketOpen),
      regularMarketDayHigh: optional(quote.regularMarketDayHigh),
      regularMarketDayLow: optional(quote.regularMarketDayLow),
      regularMarketVolume: undefined,
      currencyCode: to,
    };
  }

  private liveRate(
    from: string,
    to: string,
    memo: LiveRateMemo,
  ): Promise<number | null> {
    const key = `${from}->${to}`;
    const known = memo.get(key);
    if (known) return known;
    const asked = this.exchangeRates.getLiveRate(from, to);
    memo.set(key, asked);
    return asked;
  }

  /**
   * Daily bars in the security's currency. The pair's rate history is filled
   * first where the stored one is thin, because a stored price is not
   * recomputed when a better rate arrives later.
   */
  async convertSeries(
    conversion: PriceConversion,
    prices: readonly HistoricalPrice[],
  ): Promise<ConvertedSeries> {
    if (prices.length === 0) return { prices: [], missingDates: [] };
    const { from, to } = conversion;
    const dates = prices.map((p) => formatDateYMD(p.date)).sort();
    const start = dates[0];
    const end = dates[dates.length - 1];
    const load = () =>
      this.exchangeRates.getRateIndex(new Set([from]), to, start, end);

    let index = await load();
    const thin = dates.filter((date) => {
      const { ageDays } = resolveIndexedRate(index, from, to, date);
      return ageDays === null || ageDays > MARKET_CLOSURE_DAYS;
    });
    if (thin.length > 0 && (await this.fillRates(conversion, thin))) {
      index = await load();
    }

    const converted: HistoricalPrice[] = [];
    const missingDates: string[] = [];
    for (const price of prices) {
      const date = formatDateYMD(price.date);
      const resolution = resolveIndexedRate(index, from, to, date);
      if (resolution.rate === null) {
        missingDates.push(date);
        continue;
      }
      // Never null here: the resolution has a rate.
      const convert = (value: number) =>
        storedPrice(FxConversion.fromRateResolution(value, resolution)!);
      const optional = (value: number | null) =>
        value === null ? null : convert(value);
      converted.push({
        date: price.date,
        open: optional(price.open),
        high: optional(price.high),
        low: optional(price.low),
        close: convert(price.close),
        adjClose: optional(price.adjClose),
        volume: null,
      });
    }
    return { prices: converted, missingDates: missingDates.sort() };
  }

  /** One window over the thin dates; true when it stored anything. */
  private async fillRates(
    { from, to }: PriceConversion,
    thinDates: readonly string[],
  ): Promise<boolean> {
    const start = withLeadDays(thinDates[0], BOUNDARY_LAG_DAYS);
    const end = thinDates[thinDates.length - 1];
    try {
      // A rate row references `currencies`, and the pair's currency may be one
      // nobody on this server has chosen (BTC-EUR held in rand).
      await this.currencies.ensureCatalogCurrency(from);
      const stored = await this.exchangeRates.ensureRatesForSpan(
        from,
        to,
        start,
        end,
      );
      return stored > 0;
    } catch (error) {
      this.logger.warn(
        `Could not fill ${from}->${to} rates over ${start} to ${end}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }
}
