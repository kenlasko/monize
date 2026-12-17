import { FxAggregate } from "../common/fx-aggregate";
import type { RealizedGainEntry } from "../securities/portfolio-calculation.service";
import type {
  IncomeExpensePeriodItem,
  IncomeExpenseRealizedTotals,
  IncomeVsExpensesResponse,
} from "./dto";

/** One realized disposal in the window, in the report's currency. */
export interface RealizedSale {
  /** The sale's own date, `YYYY-MM-DD`. */
  date: string;
  /**
   * The realized gain in the reporting currency, unrounded; `null` when it
   * cannot be worked out (an unknown cost basis, or no rate).
   */
  gain: number | null;
  /** The currency `gain` is stated in: the reader's reporting currency. */
  currency: string;
  symbol: string | null;
  /** The rates the sale lacked, when `gain` is null for want of one. */
  missingRatePairs: readonly string[];
}

/**
 * A replayed disposal (`InvestmentTransactionsService.getRealizedGains`, the
 * one the Realized Gains report reads) as a sale of this report: its gain in
 * the reporting currency, the proceeds at the sale's own rate and the basis at
 * each acquisition's.
 */
export function realizedSaleOf(entry: RealizedGainEntry): RealizedSale {
  return {
    date: entry.transactionDate,
    gain: entry.inReportingCurrency.realizedGain,
    currency: entry.inReportingCurrency.currency,
    symbol: entry.symbol,
    missingRatePairs: entry.inReportingCurrency.missingRatePairs,
  };
}

/** A period's income and expenses as the window query folded them. */
interface PeriodAggregates {
  income: FxAggregate;
  expenses: FxAggregate;
}

interface RealizedPeriod {
  gains: FxAggregate;
  losses: FxAggregate;
}

/**
 * Income vs Expenses with the window's realized capital gains and losses
 * beside the operating figures (issue #3076).
 *
 * The operating figures are left exactly as they were. Each period gains
 * `realizedGains` (the sales with a positive gain), `realizedLosses` (those
 * with a negative one, a negative figure) and `totalResult`, the period's
 * income less its expenses plus both, folded as aggregates and read once
 * (`docs/specs/report-rounding-and-aggregation.md` rule 4). A sale whose gain
 * cannot be worked out is in none of the figures: the window's realized totals
 * and total result are then `null` beside the known part, and `realized`
 * names the securities and rates that are missing.
 */
export function withRealizedResult(
  response: IncomeVsExpensesResponse,
  periods: ReadonlyMap<string, PeriodAggregates>,
  sales: readonly RealizedSale[],
  /** The period key a sale's date falls in. */
  periodKeyOf: (date: string) => string,
  places: number,
): IncomeVsExpensesResponse {
  const realizedByPeriod = new Map<string, RealizedPeriod>();
  // The window's figures fold every known sale directly, so a sale whose bar
  // is not in `data` is still in the totals rather than silently dropped.
  const windowGains = new FxAggregate();
  const windowLosses = new FxAggregate();
  const unknownSecurities = new Set<string>();
  const missingRatePairs = new Set<string>();
  let unknownCount = 0;

  for (const sale of sales) {
    if (sale.gain === null || !Number.isFinite(sale.gain)) {
      unknownCount += 1;
      if (sale.symbol) unknownSecurities.add(sale.symbol);
      for (const pair of sale.missingRatePairs) missingRatePairs.add(pair);
      continue;
    }
    const key = periodKeyOf(sale.date);
    const period = realizedByPeriod.get(key) ?? {
      gains: new FxAggregate(),
      losses: new FxAggregate(),
    };
    if (sale.gain >= 0) {
      period.gains.addConverted(sale.gain);
      windowGains.addConverted(sale.gain);
    } else {
      period.losses.addConverted(sale.gain);
      windowLosses.addConverted(sale.gain);
    }
    realizedByPeriod.set(key, period);
  }

  const data: IncomeExpensePeriodItem[] = response.data.map((item) => {
    const realized = realizedByPeriod.get(item.period);
    const operating = periods.get(item.period);
    const total = new FxAggregate();
    if (operating) {
      total.merge(FxAggregate.difference(operating.income, operating.expenses));
    }
    if (realized) {
      total.merge(realized.gains);
      total.merge(realized.losses);
    }
    return {
      ...item,
      realizedGains: realized?.gains.knownSubtotalAt(places) ?? 0,
      realizedLosses: realized?.losses.knownSubtotalAt(places) ?? 0,
      totalResult: total.knownSubtotalAt(places),
    };
  });

  const windowIncome = FxAggregate.sum(
    [...periods.values()].map((p) => p.income),
  );
  const windowExpenses = FxAggregate.sum(
    [...periods.values()].map((p) => p.expenses),
  );
  const windowNet = FxAggregate.sum([windowGains, windowLosses]);
  const windowTotal = FxAggregate.sum([
    FxAggregate.difference(windowIncome, windowExpenses),
    windowNet,
  ]);

  const realizedComplete = unknownCount === 0;
  const totalComplete = realizedComplete && response.totals.net !== null;
  const knownGains = windowGains.knownSubtotalAt(places);
  const knownLosses = windowLosses.knownSubtotalAt(places);
  const knownNet = windowNet.knownSubtotalAt(places);
  const knownTotalResult = windowTotal.knownSubtotalAt(places);
  const realized: IncomeExpenseRealizedTotals = {
    gains: realizedComplete ? knownGains : null,
    losses: realizedComplete ? knownLosses : null,
    net: realizedComplete ? knownNet : null,
    totalResult: totalComplete ? knownTotalResult : null,
    knownGains,
    knownLosses,
    knownNet,
    knownTotalResult,
    unknownCount,
    unknownSecurities: [...unknownSecurities].sort(),
    missingRatePairs: [...missingRatePairs].sort(),
  };

  return { ...response, data, realized };
}
