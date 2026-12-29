import { FxAggregate } from "../common/fx-aggregate";
import type { FxConversion } from "../common/fx-conversion";
import { AnnualFigure, figureOf } from "../budgets/budget-annual-report.util";
import type { RealizedGainEntry } from "../securities/portfolio-calculation.service";
import { knownGainOf, realizedSaleOf } from "./income-realized-result";
import type {
  RawRateBasis,
  ReportCurrencyService,
} from "./report-currency.service";

/** One realized disposal, its gain in the budget's currency. */
export interface ForecastSale {
  /** The sale's own date, `YYYY-MM-DD`. */
  date: string;
  /** `null` when the gain cannot be worked out in the budget's currency. */
  gain: number | null;
  /** What `gain` is made of, for a fold that rounds once; `null` with it. */
  amount: number | FxConversion | null;
  symbol: string | null;
  missingRatePairs: readonly string[];
}

/**
 * Replayed disposals in `currency`, the budget's. A sale the replay already
 * states in it (the reporting currency, else the holding account's) is taken
 * as it is; any other is converted from the reporting currency at the rate of
 * the sale's date (INV-FX-001). A sale with no known gain, or no rate, keeps
 * its place with `gain: null` and what it lacks.
 */
export async function forecastSalesOf(
  entries: readonly RealizedGainEntry[],
  currency: string,
  reportCurrency: Pick<ReportCurrencyService, "buildConverter">,
): Promise<ForecastSale[]> {
  const stated = entries.map((entry) => {
    const sale = realizedSaleOf(entry);
    return sale.currency !== currency && entry.accountCurrencyCode === currency
      ? {
          ...sale,
          gain: entry.realizedGain,
          currency,
          // The account's own figure needs no rate into another currency.
          missingRatePairs: [],
        }
      : sale;
  });
  const basisOf = (sale: { date: string; currency: string }): RawRateBasis => ({
    currency_code: sale.currency,
    tx_date: sale.date,
    own_rate: null,
  });
  const convert = await reportCurrency.buildConverter(
    stated.filter((sale) => knownGainOf(sale) !== null).map(basisOf),
    currency,
  );
  return stated.map((sale) => {
    const { date, symbol, missingRatePairs } = sale;
    const known = knownGainOf(sale);
    if (known === null) {
      return { date, symbol, missingRatePairs, gain: null, amount: null };
    }
    const amount = convert(known, basisOf(sale));
    return amount === null
      ? {
          date,
          symbol,
          missingRatePairs: [`${sale.currency}->${currency}`],
          gain: null,
          amount: null,
        }
      : { date, symbol, missingRatePairs: [], gain: known, amount };
  });
}

/**
 * The twelve months' gains and losses. A sale with no known gain could be
 * either, so its month's gains and losses are both unknown.
 */
export function realizedMonths(sales: readonly ForecastSale[]): {
  gains: AnnualFigure[];
  losses: AnnualFigure[];
} {
  const months = Array.from({ length: 12 }, (_, i) => {
    const gains = new FxAggregate();
    const losses = new FxAggregate();
    const missing = new Set<string>();
    let complete = true;
    for (const sale of sales) {
      if (Number(sale.date.slice(5, 7)) !== i + 1) continue;
      if (sale.gain === null || sale.amount === null) {
        complete = false;
        for (const pair of sale.missingRatePairs) missing.add(pair);
      } else {
        (sale.gain >= 0 ? gains : losses).addConverted(sale.amount);
      }
    }
    const pairs = complete ? null : [...missing];
    return {
      gains: figureOf(0, gains, pairs),
      losses: figureOf(0, losses, pairs),
    };
  });
  return {
    gains: months.map((month) => month.gains),
    losses: months.map((month) => month.losses),
  };
}
