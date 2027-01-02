import { FxConversion } from "../common/fx-conversion";
import { userTodayYMD } from "../common/users-by-timezone.util";
import { Injectable, Logger } from "@nestjs/common";
import { DataSource, FindOptionsWhere, In, LessThanOrEqual } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import { Holding } from "./entities/holding.entity";
import { NON_VOID_INVESTMENT_STATUS } from "./investment-row-effects.util";
import {
  InvestmentTransaction,
  InvestmentAction,
} from "./entities/investment-transaction.entity";
import { Account, AccountSubType } from "../accounts/entities/account.entity";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import {
  HoldingWithMarketValue,
  AccountHoldings,
  AllocationItem,
} from "./portfolio.service";
import {
  MONEY_SCALE,
  moneyDecimalsFor,
  roundMoney,
  sumMoney,
} from "../common/round.util";
import { resolveUserDefaultCurrency } from "../common/default-currency.util";
import { investmentRowRateInto } from "./investment-row-fx.util";
import {
  buildRateIndex,
  RateIndex,
  resolveIndexedRate,
} from "../common/time-series/rate-index.util";
import { parseTag } from "../tags/tag-key-value.util";
import { formatDateYMD, todayYMD } from "../common/date-utils";
import { mapWithConcurrency } from "../common/concurrency.util";
import {
  FxAggregate,
  unroundedFigure,
  type SerializedFxSubtotal,
} from "../common/fx-aggregate";
import { reportFigure, reportPlacesOfCodes } from "../common/report-figure";
import {
  BondValuationService,
  SecurityValueByAccount,
} from "../bonds/bond-valuation.service";
import { bondHoldingValue } from "../bonds/bond-holding-value";
import {
  FX_MAX_RATE_AGE_DAYS,
  describeFxGap,
  resolveFxRate,
} from "../common/time-series/fx-rate-resolver";
import {
  actionsWithBase,
  baseInvestmentAction,
  CASH_INCOME_ACTIONS,
  INVESTMENT_REPLAY_ORDER,
  orderTransferOutBeforeIn,
  isUnknownCostShareMovement,
} from "./investment-replay.util";
import {
  ExpiringSecurity,
  isExpiredOpenOption,
  isOptionPastExpiry,
} from "./option-expiry.util";
import { stripBrokerageSuffix } from "../accounts/account-name.util";
import { disposalInReporting } from "./disposal-in-reporting";
import {
  ReplayedBasisGap,
  ReplayResult,
  ReplayStep,
  replayPositionBasis,
  SettlementCurrencies,
} from "./position-basis-replay";
import {
  loadSplitParentAccounts,
  SPLIT_PARENT_JOINS,
} from "./split-parent-account.util";
import { isUnvaluedSecurity } from "./unvalued-security.util";

// "As of now" portfolio valuations fetch a live spot rate per foreign
// currency. Cap concurrent quote-provider fetches so a portfolio spanning
// many currencies does not burst the provider on an interactive request.
const LIVE_FX_FETCH_CONCURRENCY = 6;

/**
 * Date-indexed history of stored daily exchange rates, keyed by the raw
 * "{from}->{to}" pair as stored in the exchange_rates table. Each entry's
 * rates are sorted ascending by date so an "as of" lookup can walk to the
 * most recent rate at or before a target date. Used to value intraday chart
 * bars that fall outside the live intraday FX series (pre-market, weekend and
 * holiday gaps, or a failed FX fetch) at the rate that actually prevailed on
 * that bar's own date rather than a single near-current rate.
 */
export type { ReplayedBasisGap };

/**
 * The parts of an account's net invested, in its own currency: its cash plus
 * what it bought, less what it sold and the income it took. The one spelling
 * of the formula: the account's figure (`netInvestedFigure`) and the
 * portfolio's total fold the same parts.
 */
export function netInvestedParts(
  cashBalance: number,
  flows: { buys: number; sells: number; income: number } | undefined,
): number[] {
  const { buys, sells, income } = flows ?? { buys: 0, sells: 0, income: 0 };
  return [cashBalance, buys, -sells, -income];
}

/** `parts` folded exactly, for a figure read once from them (rule 2). */
function exactOf(parts: readonly number[]): FxAggregate {
  const sum = new FxAggregate();
  for (const part of parts) if (part !== 0) sum.addConverted(part);
  return sum;
}

/**
 * One account's exact sums in its own currency: what its figures are read
 * from, and what a figure over several accounts of one currency folds
 * (INV-REPORT-005).
 */
export interface AccountExactSums {
  cash: FxAggregate;
  netInvested: FxAggregate;
  costBasis: FxAggregate;
  marketValue: FxAggregate;
  gainValue: FxAggregate;
  gainCost: FxAggregate;
}

/** A position rebuilt from its transactions: what is held, and what it cost. */
export interface ReplayedLot {
  /** Units the transaction history accounts for. */
  quantity: number;
  /**
   * Their cost, commissions included, in `currencyCode`.
   *
   * Only meaningful when `basisKnown`; otherwise it is the cost of the part of
   * the position the history does price, which is a different position.
   */
  costBasis: number;
  /**
   * The currency `costBasis` is actually denominated in, or null when the
   * replay could not settle on one.
   *
   * **Not** the holding account's currency, which is what this used to be
   * assumed to be. `InvestmentTransaction.exchangeRate` converts the trade out
   * of the security's currency and into the *cash or funding* account's -- the
   * account the money came from -- and that is a different account, with its
   * own currency, whenever a brokerage settles through a linked cash account
   * or a purchase is funded from elsewhere. A PLN brokerage funded in EUR
   * produced a basis in EUR and a caller comparing it against a PLN market
   * value read the FX difference as gain, then taxed it.
   *
   * A caller that reports a gain or a tax must check this against the currency
   * it is reporting in, and treat a mismatch as unknown rather than converting
   * at today's rate: the acquisition happened at the historical rate, and
   * today's would answer a different question.
   */
  currencyCode: string | null;
  /** False when the replay met a row it could not price, or could not denominate. */
  basisKnown: boolean;
  /** Which gap made it unknown, for a caller that reports the reason. */
  basisGap: ReplayedBasisGap | null;
}

export type DailyRateIndex = Map<string, Array<{ date: string; rate: number }>>;

/** The day a daily index was built against; `resolveDailyRate` reads it. */
const dailyIndexToday = new WeakMap<DailyRateIndex, string>();

/**
 * Per-request spot-rate cache keyed `"FROM->TO"`. `null` is a cached *absence*:
 * the pair was looked up and has no usable rate, so later conversions in the
 * same request return unknown immediately instead of re-running the lookups
 * and re-logging the warning per holding.
 */
export type FxRateCache = Map<string, number | null>;

/**
 * Categorised investment accounts: brokerage, standalone, and cash accounts
 * with pre-computed holdings account IDs.
 */
export interface CategorisedAccounts {
  cashAccounts: Account[];
  brokerageAccounts: Account[];
  standaloneAccounts: Account[];
  holdingsAccountIds: string[];
}

/**
 * A single SELL transaction with the cost basis and realized gain derived
 * from replaying transaction history up to the sale. All monetary fields
 * are denominated in the holding account's currency.
 */
export interface RealizedGainEntry {
  transactionId: string;
  transactionDate: string;
  accountId: string;
  accountName: string | null;
  accountCurrencyCode: string | null;
  securityId: string;
  symbol: string | null;
  securityName: string | null;
  securityCurrencyCode: string | null;
  /**
   * The row that realized the gain: a SELL or REDEEM disposes of `quantity`
   * shares, and a RETURN_OF_CAPITAL realizes what it paid beyond the basis
   * with no shares sold (`quantity` and `price` are 0).
   */
  action: InvestmentAction;
  quantity: number;
  price: number;
  commission: number;
  proceeds: number;
  /**
   * `null` when the position held shares whose cost the ledger cannot state
   * (ADD_SHARES with no price, an unpriced acquisition): what was relieved is
   * then a share of a subtotal, not of what the position cost.
   */
  costBasis: number | null;
  /** `null` with `costBasis`; the proceeds stay known. */
  realizedGain: number | null;
  /** Why `costBasis` and `realizedGain` are null; null when they are figures. */
  basisGap: ReplayedBasisGap | null;
  /**
   * The same disposal in the reader's reporting currency, from the same fold
   * with every position reported in it: the proceeds at the sale's own rate
   * or date, the basis at each acquisition's (issue #2106). A figure is null
   * when the account-currency one is, or when a row it needs has no rate.
   */
  inReportingCurrency: {
    currency: string;
    proceeds: number | null;
    costBasis: number | null;
    realizedGain: number | null;
    /**
     * `"USD->CAD"` for each rate the replay could not resolve on one of this
     * position's own dates, when a figure above is null for want of one.
     */
    missingRatePairs: string[];
  };
}

/**
 * Per-(account, security, month) capital-gain breakdown including both the
 * realized portion (from SELLs in the month, and any return of capital
 * beyond the basis) and the unrealized mark-to-market
 * change on the position. All monetary values are denominated in the holding
 * account's currency. The decomposition uses:
 *
 *   totalCapitalGain = (endValue - startValue) + sells - buys
 *   unrealizedGain   = totalCapitalGain - realizedGain
 *
 * which is equivalent to "change in market value plus net cash withdrawn from
 * the position". Months with zero quantity and zero activity are dropped.
 */
export interface CapitalGainEntry {
  month: string;
  accountId: string;
  accountName: string | null;
  accountCurrencyCode: string | null;
  securityId: string;
  symbol: string | null;
  securityName: string | null;
  securityCurrencyCode: string | null;
  startQuantity: number;
  endQuantity: number;
  /**
   * Period-boundary market values in the account's currency, and the gains
   * derived from them.
   *
   * `null` when the security's currency could not be converted into the
   * account's -- the position's value at each boundary is then unknown, so a
   * gain measured between them is too. `sells` stays known: it comes from the
   * amounts and exchange rates stored on each transaction.
   *
   * `realizedGain` and the gains derived from `buys` are additionally `null`
   * when the position's basis carries a lot whose cost the row cannot state
   * (an unpriced acquisition): a gain measured against an unknown basis is
   * unknown, never the proceeds measured against zero. `buys` itself remains
   * the known subtotal of the priced acquisitions, which is why the gain
   * fields carry the unknown rather than the cash-movement fields.
   */
  startValue: number | null;
  endValue: number | null;
  buys: number;
  sells: number;
  realizedGain: number | null;
  /** False when a disposal this period drew on a basis of unknown cost. Read as `=== false`. */
  realizedGainComplete: boolean;
  /** The gains that are known, when `realizedGainComplete` is false; otherwise null. */
  realizedGainKnownSubtotal: number | null;
  unrealizedGain: number | null;
  totalCapitalGain: number | null;
  /** Period figures the dividend report still sums across positions. */
  exactSums?: CapitalGainExactSums;
  /**
   * The same entry folded in the reader's reporting currency (issue #2130):
   * each boundary value at its own date's rate, each acquisition and sale from
   * the reporting-currency replay (its own rate or the market rate on its
   * date), and the realized gain the sum of the period's sales as Realized
   * Gains states each one (`disposalInReporting`).
   */
  inReportingCurrency: CapitalGainFiguresInReporting & { currency: string };
}

/** A capital-gain entry's money figures, in the reporting currency. */
export interface CapitalGainFiguresInReporting {
  startValue: number | null;
  endValue: number | null;
  realizedGain: number | null;
  /** The realized gains that are known, whether or not the rest are. */
  realizedGainKnownSubtotal: number | null;
  unrealizedGain: number | null;
  totalCapitalGain: number | null;
  exactSums?: CapitalGainExactSums;
  /** `"USD->CAD"` for each rate a figure is unknown for want of. */
  missingRatePairs: string[];
}

interface CapitalGainExactSums {
  startValue: SerializedFxSubtotal | null;
  endValue: SerializedFxSubtotal | null;
  totalCapitalGain: SerializedFxSubtotal | null;
}

/** One currency's running flows of a period of the capital-gains fold. */
interface PeriodFlows {
  /** Folded exactly, never `+=` in floats (INV-REPORT-005). */
  buys: FxAggregate;
  sells: FxAggregate;
  realized: FxAggregate;
  /** What the period's disposals realized on a known basis. */
  knownRealized: FxAggregate;
  /** Every flow stated its amount, and no share moved without one. */
  flowsComplete: boolean;
  /** No disposal drew on an unknown basis or lacked a rate. */
  realizedKnown: boolean;
}

const emptyFlows = (): PeriodFlows => ({
  buys: new FxAggregate(),
  sells: new FxAggregate(),
  realized: new FxAggregate(),
  knownRealized: new FxAggregate(),
  flowsComplete: true,
  realizedKnown: true,
});

/**
 * The cash part of a replayed acquisition cost or sale proceeds: an option
 * exercise's stock leg also carries the option's basis
 * (`ReplayStep.basisAdjustment`), which no period spent or received. Where
 * that basis is unknown, the leg's own cash (`ReplayStep.cashFlow`) is still
 * known. `null` when the cash is unknown; `undefined` passes through.
 */
function cashFlowOf(amount: number, step: ReplayStep | undefined): number;
function cashFlowOf(
  amount: number | null | undefined,
  step: ReplayStep | undefined,
): number | null | undefined;
function cashFlowOf(
  amount: number | null | undefined,
  step: ReplayStep | undefined,
): number | null | undefined {
  if (step?.cashFlow !== undefined) return step.cashFlow;
  if (amount === null || amount === undefined) return amount;
  const adjustment = step?.basisAdjustment;
  if (adjustment === undefined) return amount;
  return adjustment === null ? null : amount - adjustment;
}

/**
 * Add `days` to a YYYY-MM-DD date string and return a new YYYY-MM-DD string.
 * Uses UTC to avoid local-timezone drift when crossing day boundaries.
 */
function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/**
 * How far a replayed quantity may sit from the held one and still be the same
 * position. The dust threshold the portfolio views already use for "no
 * position": below it the difference cannot move a per-share figure meaningfully.
 */
const COST_BASIS_QUANTITY_TOLERANCE = 0.0001;

/**
 * The pairs a replay could not resolve on one of a position's own dates, keyed
 * `${accountId}:${securityId}`: what a figure of that position lacks, named
 * the same way by Realized Gains and the capital-gains fold.
 */
function positionMissingPairs(
  position: string,
  history: readonly InvestmentTransaction[],
  unresolved: readonly UnresolvedReplayRate[],
): string[] {
  const dates = new Set(
    history
      .filter((row) => `${row.accountId}:${row.securityId}` === position)
      .map((row) => String(row.transactionDate).slice(0, 10)),
  );
  return [
    ...new Set(
      unresolved
        .filter((rate) => dates.has(rate.onDate))
        .map((rate) => `${rate.from}->${rate.to}`),
    ),
  ];
}

/** A replay rate lookup that found no admissible rate. */
interface UnresolvedReplayRate {
  from: string;
  to: string;
  onDate: string;
}

/**
 * A position's historical cost in the reporting currency, or `null` with the
 * pair that could not be resolved on one of its own dates.
 */
interface DatedReportingCost {
  cost: number | null;
  missing: UnresolvedReplayRate | null;
}

interface PeriodBucket {
  key: string; // YYYY-MM for months, YYYY-MM-DD for days
  periodStart: string; // YYYY-MM-DD first day of period
  periodEnd: string; // YYYY-MM-DD last day of period
  priceLookupStart: string; // day before periodStart, used to value the position at period start
}

/**
 * Enumerate calendar months covered by [startDate, endDate]. Each entry
 * carries the YYYY-MM key, the (clamped) start/end day-of-month, and the
 * day-before-start date used to look up the starting price for the month.
 */
function enumerateMonths(startDate: string, endDate: string): PeriodBucket[] {
  const [sy, sm] = startDate.split("-").map(Number);
  const [ey, em] = endDate.split("-").map(Number);
  const buckets: PeriodBucket[] = [];
  let y = sy;
  let m = sm;
  while (y < ey || (y === ey && m <= em)) {
    const firstOfMonth = `${y}-${String(m).padStart(2, "0")}-01`;
    const lastDayNum = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const lastOfMonth = `${y}-${String(m).padStart(2, "0")}-${String(lastDayNum).padStart(2, "0")}`;
    const periodStart = firstOfMonth < startDate ? startDate : firstOfMonth;
    const periodEnd = lastOfMonth > endDate ? endDate : lastOfMonth;
    buckets.push({
      key: `${y}-${String(m).padStart(2, "0")}`,
      periodStart,
      periodEnd,
      priceLookupStart: addDaysIso(periodStart, -1),
    });
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return buckets;
}

/**
 * Enumerate calendar days covered by [startDate, endDate]. Each entry
 * carries the YYYY-MM-DD key and the day-before date for the start-of-day
 * price lookup.
 */
function enumerateDays(startDate: string, endDate: string): PeriodBucket[] {
  const buckets: PeriodBucket[] = [];
  let current = startDate;
  while (current <= endDate) {
    buckets.push({
      key: current,
      periodStart: current,
      periodEnd: current,
      priceLookupStart: addDaysIso(current, -1),
    });
    current = addDaysIso(current, 1);
  }
  return buckets;
}

/**
 * Service responsible for the core portfolio value calculations:
 * holdings valuation, account grouping, allocation, and CAGR. The summary's
 * time-weighted return is not here: it is the invested measure over the whole
 * life of the portfolio, answered by `PortfolioPeriodResultService`.
 *
 * Extracted from PortfolioService to keep file sizes manageable.
 */
/** What `valueBondHoldings` needs of a holding; a `Holding` row satisfies it. */
export interface BondHoldingRef {
  readonly id: string;
  readonly accountId: string;
  readonly securityId: string;
  readonly quantity: number | string;
  readonly security?: { readonly bondProgramId: string | null } | null;
}

@Injectable()
export class PortfolioCalculationService {
  private readonly logger = new Logger(PortfolioCalculationService.name);

  constructor(
    private dataSource: DataSource,
    private exchangeRateService: ExchangeRateService,
    private bondValuationService: BondValuationService,
  ) {}

  // ---------------------------------------------------------------------------
  // Currency conversion
  // ---------------------------------------------------------------------------

  /**
   * Convert an amount from one currency to another using the latest exchange
   * rates. Returns `null` when no rate exists for the pair.
   *
   * `null`, not the amount unchanged: this used to fall back to `rate = 1`,
   * which reported 1,000 USD as 1,000 EUR and gave a consumer no way to tell
   * that from a genuine 1:1 pair (audit P5-009). Rate 1 is now reachable only
   * when the two currency codes are equal. Callers accumulate through
   * `FxAggregate` so a missing rate makes the total unknown rather than wrong;
   * see `docs/specs/fx-conversion-completeness.md`.
   */
  async convertToDefault(
    amount: number,
    fromCurrency: string,
    defaultCurrency: string,
    rateCache: FxRateCache,
  ): Promise<number | null> {
    return (
      (
        await this.conversionToDefault(
          amount,
          fromCurrency,
          defaultCurrency,
          rateCache,
        )
      )?.value ?? null
    );
  }

  /**
   * `convertToDefault` held as its amount and rate (`FxConversion`), which an
   * aggregate folds exactly (INV-REPORT-005): a pair resolved from its inverse
   * observation divides by the stored rate (cached under
   * `inverseRateCacheKey`) rather than multiplying by its rounded reciprocal.
   */
  async conversionToDefault(
    amount: number,
    fromCurrency: string,
    defaultCurrency: string,
    rateCache: FxRateCache,
  ): Promise<FxConversion | null> {
    if (fromCurrency === defaultCurrency) return FxConversion.identity(amount);

    // Zero converts to zero at any rate, so it needs none. Without this an empty
    // foreign account -- no cash, no holdings, nothing invested -- reported its
    // own currency as an unresolvable pair and made the whole portfolio's totals
    // "unknown", which is the other half of the contract's missing-data rule: a
    // settled question must not be reported as one that could not be worked out.
    if (amount === 0) return FxConversion.identity(0);

    const cacheKey = `${fromCurrency}->${defaultCurrency}`;
    let rate = rateCache.get(cacheKey);
    if (rate === undefined) {
      // One door, `live` mode: the freshest stored observation in either
      // direction, still inside the age bound. Two unbounded `getLatestRate`
      // calls plus a hand-rolled reciprocal is what let this path and the
      // report path quote different rates for one pair in one session, and let
      // either of them quote a rate from months ago as "current".
      const resolved = await this.exchangeRateService.resolveStoredRate(
        fromCurrency,
        defaultCurrency,
        todayYMD(),
        { mode: "live" },
      );
      if (resolved.rate === null) {
        // The absence is cached too (`null`), so a portfolio with many
        // holdings in one unrated currency resolves the pair once per
        // request instead of re-running the lookup and re-warning per
        // holding -- the warn below is therefore once per pair per cache.
        this.logger.warn(
          describeFxGap(
            cacheKey,
            todayYMD(),
            resolved.reason ?? "no_observation",
          ),
        );
        rateCache.set(cacheKey, null);
        return null;
      }
      rate = resolved.rate;
      rateCache.set(cacheKey, rate);
      if (resolved.direction === "inverse" && resolved.observedRate) {
        rateCache.set(inverseRateCacheKey(cacheKey), resolved.observedRate);
      }
    }
    if (rate === null) return null;
    const observed = rateCache.get(inverseRateCacheKey(cacheKey));
    return observed
      ? FxConversion.divide(amount, observed)
      : FxConversion.multiply(amount, rate);
  }

  /**
   * Pre-populate the rate cache with live spot FX rates for every non-default
   * currency held across the given accounts and their holdings. The portfolio
   * summary's "as of now" valuations (holdings value, cash, allocation, net
   * invested) then convert at the current rate -- matching the live Portfolio
   * Value Over Time chart -- instead of the once-a-day stored snapshot.
   *
   * Best effort: when no rate is available for a currency the cache is left
   * unset for that pair and `convertToDefault` resolves it through the same
   * door under the same age bound. What it must not do is seed a rate the door
   * would refuse: `getLiveRate` used to fall back to an unbounded newest-row
   * read, so a 276-day-old observation was cached as "live" and every figure
   * built on it reported itself complete (issue #1390).
   */
  async primeLiveRates(
    rateCache: FxRateCache,
    accounts: Account[],
    holdingsAccountIds: string[],
    defaultCurrency: string,
  ): Promise<void> {
    const currencies = new Set<string>();
    for (const account of accounts) {
      if (account.currencyCode) currencies.add(account.currencyCode);
    }

    if (holdingsAccountIds.length > 0) {
      const rows: Array<{ currency: string | null }> = await withScopedDb(
        this.dataSource,
        (m) =>
          m
            .getRepository(Holding)
            .createQueryBuilder("h")
            .innerJoin("h.security", "s")
            .where("h.account_id IN (:...ids)", { ids: holdingsAccountIds })
            .select("DISTINCT s.currency_code", "currency")
            .getRawMany(),
      );
      for (const row of rows) {
        if (row.currency) currencies.add(row.currency);
      }
    }

    currencies.delete(defaultCurrency);

    await mapWithConcurrency(
      [...currencies],
      LIVE_FX_FETCH_CONCURRENCY,
      async (currency) => {
        const rate = await this.exchangeRateService.getLiveRate(
          currency,
          defaultCurrency,
        );
        if (rate !== null && rate > 0) {
          rateCache.set(`${currency}->${defaultCurrency}`, rate);
          // A live rate replaces any stored inverse observation the pair was
          // resolved from before, which a conversion would otherwise divide by.
          rateCache.delete(
            inverseRateCacheKey(`${currency}->${defaultCurrency}`),
          );
        }
      },
    );
  }

  /**
   * Build a date-indexed history of stored daily rates for converting each of
   * `currencies` to `defaultCurrency`, covering [startDate, endDate]. Only the
   * pairs that involve the default currency and a requested currency are kept,
   * in either direction, so `resolveDailyRate` can apply the same direct-then-
   * inverse decision used everywhere else.
   *
   * Used by the intraday Portfolio Value Over Time chart to value bars that the
   * live intraday FX series does not cover at the daily close that prevailed on
   * that bar's own date, instead of the first/latest intraday rate.
   */
  async buildDailyRateIndex(
    currencies: Iterable<string>,
    defaultCurrency: string,
    startDate: string,
    endDate: string,
    today: string = todayYMD(),
  ): Promise<DailyRateIndex> {
    const needed = new Set<string>();
    for (const c of currencies) {
      if (c && c !== defaultCurrency) needed.add(c);
    }
    const index: DailyRateIndex = new Map();
    dailyIndexToday.set(index, today);
    if (needed.size === 0) return index;

    // Load one age bound before the window opens, anchored at today when the
    // window opens later than that (a future bar resolves at today's rate).
    // Those are exactly the observations any date in [startDate, endDate] can
    // be priced by, so widening or narrowing the chart cannot change a bar's
    // rate -- which loading only the window itself did (issue #1390).
    const anchor = startDate < today ? startDate : today;
    const floor = new Date(`${anchor}T00:00:00.000Z`);
    floor.setUTCDate(floor.getUTCDate() - FX_MAX_RATE_AGE_DAYS);
    const rows = await this.exchangeRateService.getRateHistory(
      floor.toISOString().slice(0, 10),
      endDate,
    );
    for (const row of rows) {
      const from = row.fromCurrency;
      const to = row.toCurrency;
      const involvesPair =
        (needed.has(from) && to === defaultCurrency) ||
        (from === defaultCurrency && needed.has(to));
      if (!involvesPair) continue;
      const key = `${from}->${to}`;
      const arr = index.get(key);
      // rate_date is normally returned as a "YYYY-MM-DD" string (DATE columns
      // are parsed as strings, see main.ts) but tolerate a Date instance too.
      const rawDate: string | Date = row.rateDate;
      const date =
        rawDate instanceof Date
          ? formatDateYMD(rawDate)
          : String(rawDate).substring(0, 10);
      const entry = { date, rate: Number(row.rate) };
      if (arr) {
        index.set(key, [...arr, entry]);
      } else {
        index.set(key, [entry]);
      }
    }

    // getRateHistory already orders by rate_date ASC, but sort defensively so
    // the as-of walk in resolveDailyRate never depends on query ordering.
    for (const [key, arr] of index) {
      index.set(
        key,
        [...arr].sort((a, b) =>
          a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
        ),
      );
    }

    return index;
  }

  /**
   * Resolve the stored daily rate for converting 1 unit of `from` to `to` as of
   * `dateStr` (YYYY-MM-DD) from a `DailyRateIndex`, through the one door.
   *
   * Returns `undefined` when no admissible observation exists in either
   * direction, so callers report the bar as unknown. It used to end in
   * `best ?? rates[0].rate` -- the earliest stored rate, from after the bar
   * being valued (issue #1390).
   */
  resolveDailyRate(
    index: DailyRateIndex,
    from: string,
    to: string,
    dateStr: string,
  ): number | undefined {
    const resolved = resolveFxRate(
      from,
      to,
      dateStr,
      (f, t) => index.get(`${f}->${t}`),
      { today: dailyIndexToday.get(index) ?? todayYMD() },
    );
    return resolved.rate === null ? undefined : resolved.rate;
  }

  // ---------------------------------------------------------------------------
  // Account categorisation
  // ---------------------------------------------------------------------------

  /**
   * Split a list of investment accounts into cash, brokerage, and standalone
   * buckets and derive the IDs of accounts that carry holdings.
   */
  categoriseAccounts(accounts: Account[]): CategorisedAccounts {
    const cashAccounts = accounts.filter(
      (a) => a.accountSubType === AccountSubType.INVESTMENT_CASH,
    );
    const brokerageAccounts = accounts.filter(
      (a) => a.accountSubType === AccountSubType.INVESTMENT_BROKERAGE,
    );
    const standaloneAccounts = accounts.filter(
      (a) => a.accountSubType === null || a.accountSubType === undefined,
    );
    const holdingsAccountIds = [
      ...brokerageAccounts.map((a) => a.id),
      ...standaloneAccounts.map((a) => a.id),
    ];
    return {
      cashAccounts,
      brokerageAccounts,
      standaloneAccounts,
      holdingsAccountIds,
    };
  }

  // ---------------------------------------------------------------------------
  // Cash balance helpers
  // ---------------------------------------------------------------------------

  /**
   * Get effective cash balances (excluding future-dated transactions)
   * for the given accounts. Uses the account's currentBalance field,
   * which is already maintained to exclude future-dated transactions
   * by recalculateCurrentBalance / updateBalance.
   */
  async computeEffectiveBalances(
    accountIds: string[],
  ): Promise<Map<string, number>> {
    const effectiveBalances = new Map<string, number>();
    if (accountIds.length === 0) return effectiveBalances;

    const accounts = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Account).find({
        where: { id: In(accountIds) },
        select: ["id", "currentBalance"],
      }),
    );
    for (const account of accounts) {
      effectiveBalances.set(
        account.id,
        roundMoney(Number(account.currentBalance)),
      );
    }
    return effectiveBalances;
  }

  /**
   * Sum cash balances across the given accounts, converting to defaultCurrency.
   */
  async computeTotalCashValue(
    accounts: Account[],
    effectiveBalances: Map<string, number>,
    defaultCurrency: string,
    rateCache: FxRateCache,
    places: number,
  ): Promise<{
    /** The cash, read once at `places`, the reporting currency's own. */
    total: number;
    /**
     * The cash as the aggregate `total` reads, for a caller that folds it into
     * the portfolio value or divides it before anything is rounded.
     */
    aggregate: FxAggregate;
    /** Each converted balance `aggregate` is the sum of. */
    balances: { account: Account; value: FxAggregate }[];
    fxComplete: boolean;
    missingRatePairs: string[];
  }> {
    const cash = new FxAggregate();
    const balances: { account: Account; value: FxAggregate }[] = [];
    for (const a of accounts) {
      const balance = effectiveBalances.get(a.id) ?? Number(a.currentBalance);
      const converted = await this.conversionToDefault(
        balance,
        a.currencyCode,
        defaultCurrency,
        rateCache,
      );
      cash.add(converted, a.currencyCode, defaultCurrency);
      if (converted !== null) {
        balances.push({ account: a, value: FxAggregate.of(converted) });
      }
    }
    // The gap is returned, not only logged. A log is invisible to the API and to
    // every consumer downstream, so a caller had no way to tell this subtotal
    // from a complete total -- which is how an incomplete cash figure reached a
    // Monte Carlo starting balance (review finding FR-005).
    if (!cash.isComplete) {
      this.logger.warn(
        `Cash total omits balances with no exchange rate (${cash.missingPairs.join(", ")})`,
      );
    }
    return {
      total: cash.knownSubtotalAt(places),
      aggregate: cash,
      balances,
      fxComplete: cash.isComplete,
      missingRatePairs: cash.missingPairs,
    };
  }

  // ---------------------------------------------------------------------------
  // Investment flow helpers
  // ---------------------------------------------------------------------------

  /**
   * Compute per-account investment transaction sums (BUYs, SELLs, Income)
   * for Net Invested calculation.
   *
   * `total_amount` is stored in the security's native currency, so each row
   * is multiplied by its `exchange_rate` (security currency -> cash account
   * currency) to keep the returned figures in the holding account's cash
   * currency. This matches the units of the per-account `cashBalance` used
   * by `buildHoldingsByAccount`, preventing a USD + CAD mix-up when the
   * security and the account use different currencies.
   */
  async computeInvestmentFlows(
    userId: string,
    accountIds: string[],
  ): Promise<Map<string, { buys: number; sells: number; income: number }>> {
    const investmentFlows = new Map<
      string,
      { buys: number; sells: number; income: number }
    >();
    if (accountIds.length === 0) return investmentFlows;

    const flowRows: {
      account_id: string;
      buys: string;
      sells: string;
      income: string;
    }[] = await withScopedDb(this.dataSource, async (m) =>
      m.query(
        `SELECT account_id,
                COALESCE(SUM(CASE WHEN action = ANY($6) THEN total_amount * exchange_rate ELSE 0 END), 0) as buys,
                COALESCE(SUM(CASE WHEN action = ANY($3) THEN total_amount * exchange_rate ELSE 0 END), 0) as sells,
                COALESCE(SUM(CASE WHEN action = ANY($4) THEN total_amount * exchange_rate ELSE 0 END), 0) as income
         FROM investment_transactions
         WHERE user_id = $1
           AND account_id = ANY($2)
           AND transaction_date <= $5::date
           AND status != 'VOID'
         GROUP BY account_id`,
        [
          userId,
          accountIds,
          // A CD/bond redemption's proceeds are a sale's; the term'd gain
          // distributions are income. Lists come from the shared constants so
          // a future refinement cannot fall out of this aggregate silently.
          // A return of capital is capital coming back out, as a sale's
          // proceeds are: it is cash in the sleeve that no deposit put there.
          actionsWithBase([
            InvestmentAction.SELL,
            InvestmentAction.RETURN_OF_CAPITAL,
          ]),
          CASH_INCOME_ACTIONS,
          await userTodayYMD(m, userId),
          // A purchase, a cover included, and an other expense: cash the
          // holding cost, as a commission is, not cash taken out of the sleeve.
          actionsWithBase([
            InvestmentAction.BUY,
            InvestmentAction.MISC_EXPENSE,
          ]),
        ],
      ),
    );
    for (const row of flowRows) {
      investmentFlows.set(row.account_id, {
        buys: Number(row.buys),
        sells: Number(row.sells),
        income: Number(row.income),
      });
    }
    return investmentFlows;
  }

  /**
   * Each account's net investment flow (BUYs less SELLs, redemptions, returns
   * of capital and income, the part of Net Invested that is history) in the
   * reporting currency, every row by `investmentRowRateInto`: its own settled
   * rate where that reaches the reporting currency (INV-FX-002), carried on or
   * replaced by the market rate on its own date (INV-FX-001). A decade of
   * deposits is what it cost the reader then, not at today's rate (issue
   * #2106). `null` is an account with a row no admissible rate reaches.
   */
  async computeNetInvestmentFlowsInReporting(
    userId: string,
    accountIds: readonly string[],
    reportingCurrency: string,
  ): Promise<Map<string, number | null>> {
    const result = new Map<string, number | null>();
    if (accountIds.length === 0) return result;
    return withScopedDb(this.dataSource, async (m) => {
      const today = await userTodayYMD(m, userId);
      // The amount is in the security's currency (the account's for a row with
      // no security) and its own rate takes it into the settlement account's:
      // the split's for an embedded row, else the funding account, else the
      // linked cash account, else the account --
      // the same order the transaction-history summary reads.
      const rows: {
        account_id: string;
        tx_date: string;
        amount_currency: string | null;
        settlement_currency: string | null;
        exchange_rate: string | null;
        flow: string;
      }[] = await m.query(
        `SELECT it.account_id,
                TO_CHAR(it.transaction_date, 'YYYY-MM-DD') AS tx_date,
                COALESCE(s.currency_code, a.currency_code) AS amount_currency,
                COALESCE(split_parent.currency_code, f.currency_code,
                         cash.currency_code, a.currency_code)
                  AS settlement_currency,
                it.exchange_rate::text AS exchange_rate,
                COALESCE(SUM(CASE
                  WHEN it.action = ANY($7) THEN it.total_amount
                  WHEN it.action = ANY($3) OR it.action = ANY($4) THEN -it.total_amount
                  ELSE 0
                END), 0) AS flow
           FROM investment_transactions it
           LEFT JOIN securities s ON s.id = it.security_id
           LEFT JOIN accounts a ON a.id = it.account_id
           LEFT JOIN accounts f ON f.id = it.funding_account_id
           LEFT JOIN accounts cash
             ON cash.id = a.linked_account_id
            AND a.account_sub_type = $5${SPLIT_PARENT_JOINS}
          WHERE it.user_id = $1
            AND it.account_id = ANY($2)
            AND it.transaction_date <= $6::date
            AND it.status != 'VOID'
          GROUP BY it.account_id, it.transaction_date, 3, 4, it.exchange_rate`,
        [
          userId,
          [...accountIds],
          // The same lists `computeInvestmentFlows` sums.
          actionsWithBase([
            InvestmentAction.SELL,
            InvestmentAction.RETURN_OF_CAPITAL,
          ]),
          CASH_INCOME_ACTIONS,
          // Only a brokerage settles in its linked cash account.
          AccountSubType.INVESTMENT_BROKERAGE,
          today,
          actionsWithBase([
            InvestmentAction.BUY,
            InvestmentAction.MISC_EXPENSE,
          ]),
        ],
      );
      for (const accountId of accountIds) result.set(accountId, 0);
      if (rows.length === 0) return result;

      const currencies = new Set<string>();
      for (const row of rows) {
        if (row.amount_currency) currencies.add(row.amount_currency);
        if (row.settlement_currency) currencies.add(row.settlement_currency);
      }
      currencies.delete(reportingCurrency);
      const days = rows.map((row) => row.tx_date).sort();
      const index = await buildRateIndex(
        (sql, params) => m.query(sql, params),
        currencies,
        reportingCurrency,
        days[0],
        days[days.length - 1],
        undefined,
        today,
      );
      const rateOn = (from: string, to: string, date: string) =>
        resolveIndexedRate(index, from, to, date).rate;

      for (const row of rows) {
        const flow = Number(row.flow) || 0;
        // Read before defaulting: `?? 0` would turn an account an earlier row
        // already made unknown back into zero, whatever the row order.
        const held = result.get(row.account_id);
        if (held === null || flow === 0) continue;
        const { rate } = await investmentRowRateInto(
          reportingCurrency,
          {
            amountCurrency: row.amount_currency,
            settlementCurrency: row.settlement_currency,
            exchangeRate: row.exchange_rate,
            date: row.tx_date,
          },
          rateOn,
        );
        result.set(
          row.account_id,
          rate === null ? null : roundMoney((held ?? 0) + flow * rate),
        );
      }
      return result;
    });
  }

  // ---------------------------------------------------------------------------
  // Holdings valuation
  // ---------------------------------------------------------------------------

  /**
   * Historical cost basis per (account, security), rebuilt by walking the
   * transaction history chronologically. Average cost, not FIFO: the whole
   * application values a position at its blended average, and a second model
   * here would disagree with everything it is displayed beside.
   *
   * **Acquisition (BUY, REINVEST).** The basis grows by
   * `(quantity × price + acquisition commission) × exchange rate`. The
   * commission is inside it because it is part of what the shares cost, and
   * inside the conversion because it was charged in the currency of the trade.
   *
   * **Denomination.** `exchangeRate` converts out of the security's currency
   * and into the *settlement* account's -- the funding account when the row
   * names one, otherwise the brokerage's linked cash account, otherwise the
   * brokerage itself. That is the currency the lot reports, and it is **not**
   * necessarily the holding account's. A consumer compares `currencyCode`
   * against the currency it is reporting in; a mismatch is unknown, never a
   * conversion, because today's rate cannot answer a question about a
   * historical purchase.
   *
   * **Partial disposal (SELL, TRANSFER_OUT).** Basis is drawn down at the
   * running average, so selling a third of a position releases a third of its
   * cost and the remainder keeps the same per-share average.
   *
   * **Transfer (TRANSFER_OUT/TRANSFER_IN pair).** Not a disposal and not an
   * acquisition: the destination takes exactly the basis the source released,
   * in the source's currency, together with the share of the acquisition
   * commission already blended into it. A partial transfer therefore splits
   * the basis in the same proportion as the units, and the total across the
   * pair is conserved. The legs are matched on `linkedTransactionId`, which
   * `transferSecurity` writes on both.
   *
   * **Unknown propagates.** The basis is reported unknown -- with a
   * `basisGap` naming which of these it was -- when the history contains an
   * acquisition with no price (`unpriced_acquisition`), a quantity-only row
   * that moved units without a cost (`quantity_only_action`), acquisitions
   * that settled in two different currencies (`mixed_basis_currency`), or a
   * transfer whose source leg is unpriced or outside the accounts being
   * replayed (`transferred_basis_unknown`). Unknown never degrades to zero,
   * and it survives being carried through a transfer.
   *
   * Quantity-only rows (`isUnknownCostShareMovement`: a REMOVE_SHARES, or an
   * ADD_SHARES with no positive price) move units and carry no cost, so they
   * leave the running cost alone and mark the lot's basis **unknown**
   * (`basisKnown: false`). A priced ADD_SHARES is an acquisition at its own
   * `acquisitionCost` and keeps the basis known. They are not a zero-cost sleeve: what
   * those units cost is not in the ledger at all. `computeHoldingsMap`
   * (`HoldingsService`) is now the only writer of `quantity` and
   * `average_cost`, and it holds `totalCost` fixed across such a row, so the
   * per-share average moves with the count while the money behind it stays
   * whatever the priced rows said. That is a projection of an unknown, not a
   * measurement of one, so it is not reported as a basis here.
   *
   * SPLIT is not in that class: it scales quantity and preserves total cost,
   * which is what both live paths do, so the per-share average adjusts and the
   * basis stays known.
   *
   * Returns the **quantity as well as the money**, because the two only mean
   * anything together. A basis replayed from an incomplete history is a real
   * number for a smaller position than the one being valued: 50 of 100 shares
   * imported gives a basis for 50, and pairing it with today's 100-share market
   * value reports a gain that is mostly the missing half. A caller pairing this
   * with a current holding must compare the quantities **per (account,
   * security)** and treat a mismatch as unknown. Comparing sums instead lets a
   * surplus of 30 units in one account cancel a shortfall of 30 in another and
   * report both bases as reconciled.
   *
   * `history` is the accounts' history as {@link holdingsHistory} reads it,
   * for a caller that replays it more than once; it is read here otherwise.
   *
   * @returns Map keyed by `${accountId}:${securityId}` -> the replayed lot,
   *          each carrying the currency its basis is denominated in.
   */
  async calculateCostBasisLotsInAccountCurrency(
    userId: string,
    holdingsAccountIds: string[],
    history?: readonly InvestmentTransaction[],
  ): Promise<Map<string, ReplayedLot>> {
    const result = new Map<string, ReplayedLot>();
    if (holdingsAccountIds.length === 0) return result;

    const transactions =
      history ??
      (await this.holdingsHistory(userId, holdingsAccountIds, false));

    // No history, no lots, and so nothing to denominate. Returning before the
    // account read keeps the common empty case at one query.
    if (transactions.length === 0) return result;

    // Where each transaction's converted amount actually landed. Resolved for
    // the whole batch up front rather than per row: the funding accounts are
    // an arbitrary set and looking each one up inside the loop would be a
    // query per transaction.
    const settlement = await this.settlementCurrencies(
      userId,
      holdingsAccountIds,
      transactions,
    );

    // The shared replay (`replayPositionBasis`); the lots read the basis as it
    // is, in the currency it settled in, and a transfer whose source leg is not
    // among these rows is unknown.
    const { positions } = replayPositionBasis(transactions, {
      settlement,
      orphanTransferIn: "unknown",
    });

    for (const [key, entry] of positions) {
      result.set(key, {
        quantity: entry.quantity,
        costBasis: roundMoney(entry.costBasis),
        currencyCode: entry.currencyCode,
        basisKnown: entry.basisGap === null,
        basisGap: entry.basisGap,
      });
    }

    return result;
  }

  /**
   * The holdings accounts' investment history up to today, in replay order:
   * rows as effects, so a VOID transaction (which moved no shares and no cost)
   * is left out. Read with each row's security and account, which the
   * reporting-currency replay needs and the account-currency replay reads for
   * an adjustment's currency alone, so one read serves both (issue #2130).
   */
  private holdingsHistory(
    userId: string,
    holdingsAccountIds: string[],
    /**
     * False for a caller that replays in the account's currency alone, which
     * reads only the security's currency, for a cost basis adjustment.
     */
    withRelations = true,
  ): Promise<InvestmentTransaction[]> {
    if (holdingsAccountIds.length === 0) return Promise.resolve([]);
    return withScopedDb(this.dataSource, async (m) =>
      m.getRepository(InvestmentTransaction).find({
        where: {
          userId,
          accountId: In(holdingsAccountIds),
          transactionDate: LessThanOrEqual(await userTodayYMD(m, userId)),
          status: NON_VOID_INVESTMENT_STATUS,
        },
        relations: withRelations ? ["security", "account"] : ["security"],
        order: INVESTMENT_REPLAY_ORDER,
      }),
    );
  }

  /**
   * Currency each account settles a trade in, for every account the replay can
   * be pointed at -- in the two roles an account can play, because the real
   * resolution treats them differently.
   *
   * A brokerage does not hold the cash: `InvestmentTransactionsService` posts
   * the converted amount to the funding account when the row names one
   * (`accountsService.findOne(fundingAccountId)` -- that account, whatever it
   * is), and otherwise to the brokerage's linked cash account
   * (`findCashAccount`, which redirects). This mirrors that resolution rather
   * than re-deriving it, and the two must be changed together.
   *
   * One map applying the redirect to every account did not mirror it: a funding
   * account that is itself a brokerage with a linked cash account came back as
   * the linked account's currency, while the trade had settled in the funding
   * account's own -- so a basis in the right currency was reported in the wrong
   * one, or a same-currency pair was called mixed and the basis thrown away.
   *
   * A brokerage with no linked cash account settles in its own currency, which
   * is the single-account case and by far the common one, so the two maps agree
   * for almost every account.
   */
  private async settlementCurrencies(
    userId: string,
    holdingsAccountIds: string[],
    transactions: readonly InvestmentTransaction[],
  ): Promise<SettlementCurrencies> {
    const wanted = new Set<string>(holdingsAccountIds);
    for (const tx of transactions) {
      if (tx.fundingAccountId) wanted.add(tx.fundingAccountId);
    }

    const accounts = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Account).find({
        where: { userId, id: In([...wanted]) },
        select: {
          id: true,
          currencyCode: true,
          accountSubType: true,
          linkedAccountId: true,
        },
      }),
    );
    const byId = new Map(accounts.map((account) => [account.id, account]));

    // A linked cash account is not necessarily one of the above -- it is not a
    // holdings account and need never have funded a row explicitly.
    const linkedIds = accounts
      .map((account) => account.linkedAccountId)
      .filter((id): id is string => Boolean(id) && !byId.has(id as string));
    if (linkedIds.length > 0) {
      const linked = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Account).find({
          where: { userId, id: In(linkedIds) },
          select: { id: true, currencyCode: true },
        }),
      );
      for (const account of linked) byId.set(account.id, account);
    }

    const own = new Map<string, string>();
    const brokerage = new Map<string, string>();
    for (const account of byId.values()) {
      if (account.currencyCode) own.set(account.id, account.currencyCode);
      const linked =
        account.accountSubType === AccountSubType.INVESTMENT_BROKERAGE &&
        account.linkedAccountId
          ? byId.get(account.linkedAccountId)
          : undefined;
      const currency = (linked ?? account).currencyCode;
      if (currency) brokerage.set(account.id, currency);
    }
    const parents = await withScopedDb(this.dataSource, (m) =>
      loadSplitParentAccounts(
        m,
        userId,
        transactions.map((tx) => tx.transactionSplitId),
      ),
    );
    const splitParent = new Map(
      [...parents].map(([splitId, parent]) => [splitId, parent.currencyCode]),
    );
    return { own, brokerage, splitParent };
  }

  /**
   * Replayed bases that a caller may state as a figure in the account's own
   * currency, keyed the same way as the lots.
   *
   * There used to be a projection here that returned `lot.costBasis` and
   * nothing else. It threw away the two fields that say whether the number
   * means anything -- `basisKnown` and `currencyCode` -- and its caller then
   * treated whatever came back as a cost in the *account's* currency. A PLN
   * brokerage funded from EUR contributed a EUR figure to a PLN total, and a
   * position the history could not price contributed a confident partial sum.
   * A number with its qualifications stripped off is not a smaller answer, it
   * is a different one.
   *
   * So the filtering happens here rather than at the call site: an entry is
   * present only when the replay knows the basis, denominated it in the currency
   * asked for, *and* replayed the same number of units the holding actually has.
   * Everything else is absent, and a caller that finds nothing falls back to
   * whatever it does when there is no history at all. Converting the mismatch
   * instead would need today's rate to answer a question about a historical
   * purchase.
   *
   * The quantity comparison is the rule
   * `calculateCostBasisLotsInAccountCurrency` states for every caller, applied
   * here so the claim and its one call site agree. A basis replayed from an
   * incomplete history is a real cost for a smaller position: 50 of 100 shares
   * imported gives a basis for 50, and setting that against a 100-share market
   * value reports a gain that is mostly the missing half. Per (account,
   * security), never on sums -- a surplus of 30 units in one account would
   * otherwise cancel a shortfall of 30 in another and both would pass.
   */
  private async knownCostBasesIn(
    userId: string,
    holdingsAccountIds: string[],
    history: readonly InvestmentTransaction[],
    currencyByAccount: Map<string, string>,
    /** Units actually held, keyed `${accountId}:${securityId}`. */
    quantityByKey: Map<string, number>,
  ): Promise<Map<string, number>> {
    const lots = await this.calculateCostBasisLotsInAccountCurrency(
      userId,
      holdingsAccountIds,
      history,
    );
    const usable = new Map<string, number>();
    for (const [key, lot] of lots) {
      if (!lot.basisKnown || lot.currencyCode === null) continue;
      const accountId = key.slice(0, key.indexOf(":"));
      if (currencyByAccount.get(accountId) !== lot.currencyCode) continue;
      const held = quantityByKey.get(key);
      if (
        held === undefined ||
        Math.abs(held - lot.quantity) > COST_BASIS_QUANTITY_TOLERANCE
      ) {
        continue;
      }
      usable.set(key, lot.costBasis);
    }
    return usable;
  }

  /**
   * Each held position's historical cost in the reporting currency: the same
   * fold as the lots, with every acquisition converted at its own row's
   * amounts or the market rate on its own date (decision on issue #2106, so a
   * cost is what the shares cost the reader when they were bought, and the gain
   * includes the currency's move since). Converting the account-currency basis
   * at today's rate read a lifetime of purchases at one day's rate.
   *
   * Keyed `${accountId}:${securityId}`, present only where the replay holds the
   * units the holding does; `null` where a row it needs has no rate.
   */
  private async historicalCostBasesInReporting(
    userId: string,
    /** The holdings accounts' history, {@link holdingsHistory}'s read. */
    transactions: readonly InvestmentTransaction[],
    reportingCurrency: string,
    /** Units actually held, keyed `${accountId}:${securityId}`. */
    quantityByKey: Map<string, number>,
  ): Promise<Map<string, DatedReportingCost>> {
    const usable = new Map<string, DatedReportingCost>();
    if (transactions.length === 0) return usable;
    const { positions, unresolved } = await this.replayWithRates(
      userId,
      transactions,
      reportingCurrency,
      "unknown",
    );
    for (const [key, entry] of positions) {
      const held = quantityByKey.get(key);
      if (
        held === undefined ||
        Math.abs(held - entry.quantity) > COST_BASIS_QUANTITY_TOLERANCE
      ) {
        continue;
      }
      if (entry.basisGap === null) {
        usable.set(key, { cost: roundMoney(entry.costBasis), missing: null });
      } else {
        // Unknown in the reporting currency, whatever the gap: a missing rate
        // on one of its own dates, or a transfer-in whose source lacked one.
        // Never the account-currency basis at today's rate. Name the pair that
        // could not be resolved on one of this position's own dates, in one of
        // its own currencies where that tells them apart, so the reader is
        // told which rate to add.
        const own = transactions.filter(
          (tx) => `${tx.accountId}:${tx.securityId}` === key,
        );
        const dates = new Set(
          own.map((tx) => String(tx.transactionDate).slice(0, 10)),
        );
        const codes = new Set(
          own.flatMap((tx) => [
            tx.security?.currencyCode,
            tx.account?.currencyCode,
          ]),
        );
        const onItsDates = unresolved.filter((rate) => dates.has(rate.onDate));
        const gap =
          onItsDates.find((rate) => codes.has(rate.from)) ??
          onItsDates[0] ??
          unresolved.find((rate) => codes.has(rate.from)) ??
          null;
        usable.set(key, { cost: null, missing: gap });
      }
    }
    return usable;
  }

  /**
   * Replay the user's investment transaction history to compute the realized
   * gain or loss of each SELL transaction using the average-cost method.
   *
   * It reads the shared `replayPositionBasis`, the same fold as
   * `calculateCostBasisLotsInAccountCurrency` and the capital-gains-by-period
   * report, so the three cannot disagree about one position: the acquisition
   * commission is in the basis, a lot of unknown cost (ADD_SHARES with no
   * price, an unpriced acquisition) makes every sale drawn on it unknown, and
   * the figures are in the holding account's currency. A row settled in
   * another currency is converted by its own amounts where they reach the
   * account's currency and by the market rate on its own date otherwise; with
   * no rate the gain is `null` and `basisGap` is `mixed_basis_currency`
   * (`docs/specs/realized-gain-basis-and-currency.md`).
   *
   * The entire history is replayed regardless of the requested date range so
   * SELLs early in the range still see cost basis built up by prior BUYs; only
   * the returned rows are filtered to the requested window.
   */
  async calculateRealizedGains(
    userId: string,
    opts: {
      accountIds?: string[];
      startDate?: string;
      endDate?: string;
    } = {},
  ): Promise<RealizedGainEntry[]> {
    const { accountIds, startDate, endDate } = opts;

    // Not filtered by account: a lot transferred in from an account the caller
    // did not ask about still carries its basis (A26-M21), so the replay reads
    // every account's rows and only the RESULTS are filtered by `accountIds`.
    const where: FindOptionsWhere<InvestmentTransaction> = { userId };
    if (endDate) {
      where.transactionDate = LessThanOrEqual(endDate);
    }

    // Rows as effects: a VOID transaction moved no shares and no cost.
    where.status = NON_VOID_INVESTMENT_STATUS;

    const fetched = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(InvestmentTransaction).find({
        where,
        relations: ["security", "account"],
        order: INVESTMENT_REPLAY_ORDER,
      }),
    );
    const { steps } = await this.replayWithRates(userId, fetched);
    // The same history folded with every position in the reporting currency,
    // so a gain across accounts of several currencies is a historical cost
    // against the sale's own proceeds, not both converted at today's rate.
    const reporting = await resolveUserDefaultCurrency(this.dataSource, userId);
    const inReporting = fetched.some(
      (tx) => (tx.account?.currencyCode ?? reporting) !== reporting,
    )
      ? await this.replayWithRates(userId, fetched, reporting)
      : { steps, unresolved: [] as UnresolvedReplayRate[] };
    const requestedAccounts =
      accountIds && accountIds.length > 0 ? new Set(accountIds) : null;
    const results: RealizedGainEntry[] = [];
    // The pairs each position lacks on its own dates, worked out once a
    // position needs them rather than once per sale.
    const pairsByPosition = new Map<string, string[]>();
    const missingPairsOf = (position: string): string[] => {
      const known = pairsByPosition.get(position);
      if (known) return known;
      const pairs = positionMissingPairs(
        position,
        fetched,
        inReporting.unresolved,
      );
      pairsByPosition.set(position, pairs);
      return pairs;
    };

    for (const tx of orderTransferOutBeforeIn(fetched)) {
      const disposal = steps.get(tx)?.disposal;
      if (!disposal || !tx.securityId) continue;
      if (
        (startDate && tx.transactionDate < startDate) ||
        (requestedAccounts && !requestedAccounts.has(tx.accountId))
      ) {
        continue;
      }

      const isReturnOfCapital =
        baseInvestmentAction(tx.action) === InvestmentAction.RETURN_OF_CAPITAL;
      // A return of capital is a realized gain only for what the basis could
      // not absorb, on the distribution's date with no shares sold. One whose
      // amount cannot be stated (no usable rate) is skipped, as before.
      if (
        isReturnOfCapital &&
        (disposal.proceeds === null ||
          disposal.proceeds - disposal.basisRelieved <= 0)
      ) {
        continue;
      }

      const known = disposal.gap === null && disposal.proceeds !== null;
      results.push({
        transactionId: tx.id,
        transactionDate: tx.transactionDate,
        accountId: tx.accountId,
        accountName: tx.account?.name ?? null,
        accountCurrencyCode: tx.account?.currencyCode ?? null,
        securityId: tx.securityId,
        symbol: tx.security?.symbol ?? null,
        securityName: tx.security?.name ?? null,
        securityCurrencyCode: tx.security?.currencyCode ?? null,
        action: tx.action,
        quantity: isReturnOfCapital ? 0 : Math.abs(Number(tx.quantity) || 0),
        price: isReturnOfCapital ? 0 : Number(tx.price) || 0,
        commission: Number(tx.commission) || 0,
        // Unconverted proceeds stay as the row settled them; the gain is null.
        // Each figure leaves unrounded: the page sums a security's sales and
        // reads the sum once (INV-REPORT-005).
        proceeds: unroundedFigure(
          disposal.proceeds ?? disposal.settledProceeds,
        ),
        costBasis: known ? unroundedFigure(disposal.basisRelieved) : null,
        realizedGain:
          known && disposal.realizedGain !== null
            ? unroundedFigure(disposal.realizedGain)
            : null,
        basisGap: disposal.gap,
        inReportingCurrency: this.realizedInReporting(
          reporting,
          disposalInReporting(disposal, inReporting.steps.get(tx)?.disposal),
          () => missingPairsOf(`${tx.accountId}:${tx.securityId}`),
        ),
      });
    }

    return results;
  }

  /**
   * One sale's figures in the reporting currency (`disposalInReporting`); a
   * figure null for want of a rate names the pairs this position could not
   * resolve on its own dates.
   */
  private realizedInReporting(
    currency: string,
    figures: ReturnType<typeof disposalInReporting>,
    /** The pairs the sale's position lacks on its own dates. */
    missingPairs: () => string[],
  ): RealizedGainEntry["inReportingCurrency"] {
    const { proceeds, costBasis, realizedGain } = figures;
    const missingRatePairs =
      proceeds === null || realizedGain === null ? missingPairs() : [];
    return { currency, proceeds, costBasis, realizedGain, missingRatePairs };
  }

  /**
   * Replay `transactions` with the holding account's currency as the report
   * currency. The replay is synchronous, so it runs once to learn which market
   * rates it wants (a row settled in a third currency), the rates are resolved
   * as of each row's own date (INV-FX-001), and it runs again with them. A pair
   * with no rate stays null and the replay reports the figure unknown.
   */
  private async replayWithRates(
    userId: string,
    transactions: readonly InvestmentTransaction[],
    /** Report every position in this currency rather than its account's. */
    targetCurrency?: string,
    orphanTransferIn: "own_row" | "unknown" = "own_row",
  ): Promise<ReplayResult & { unresolved: UnresolvedReplayRate[] }> {
    const accountIds = [...new Set(transactions.map((tx) => tx.accountId))];
    // The row says when a trade can settle elsewhere: a funding account, a
    // split it is embedded in, or a brokerage with a linked cash account.
    // Without any of them every
    // row settles in its own account's currency and there is nothing to read.
    const settlement = transactions.some(
      (tx) =>
        tx.fundingAccountId ||
        tx.transactionSplitId ||
        tx.account?.linkedAccountId,
    )
      ? await this.settlementCurrencies(userId, accountIds, transactions)
      : {
          own: new Map<string, string>(),
          brokerage: new Map<string, string>(),
        };

    const resolved = new Map<string, number | null>();
    const wanted = new Map<
      string,
      { from: string; to: string; onDate: string }
    >();
    const run = () =>
      replayPositionBasis(transactions, {
        settlement,
        orphanTransferIn,
        targetCurrency,
        rateFor: (from, to, onDate) => {
          const key = `${from}->${to}@${onDate}`;
          const known = resolved.get(key);
          if (known !== undefined) return known;
          wanted.set(key, { from, to, onDate });
          return null;
        },
      });

    const first = run();
    if (wanted.size === 0) return { ...first, unresolved: [] };
    const unresolved: UnresolvedReplayRate[] = [];
    // Into one target currency every acquisition of a foreign account asks for
    // its own day's rate, so the history is loaded once for the span rather
    // than looked up a day at a time; the same resolver answers either way.
    const index =
      targetCurrency === undefined
        ? null
        : await this.targetRateIndex(wanted.values(), targetCurrency);
    for (const [key, { from, to, onDate }] of wanted) {
      const rate =
        index !== null && to === targetCurrency
          ? resolveIndexedRate(index, from, to, onDate).rate
          : (
              await this.exchangeRateService.resolveStoredRate(
                from,
                to,
                onDate,
                { mode: "historical" },
              )
            ).rate;
      resolved.set(key, rate);
      if (rate === null) unresolved.push({ from, to, onDate });
    }
    wanted.clear();
    return { ...run(), unresolved };
  }

  /** The stored history the wanted lookups into `target` need, in one read. */
  private async targetRateIndex(
    wanted: Iterable<{ from: string; to: string; onDate: string }>,
    target: string,
  ): Promise<RateIndex> {
    const froms = new Set<string>();
    let start: string | null = null;
    let end: string | null = null;
    for (const { from, to, onDate } of wanted) {
      if (to !== target) continue;
      froms.add(from);
      if (start === null || onDate < start) start = onDate;
      if (end === null || onDate > end) end = onDate;
    }
    return start === null || end === null
      ? new Map()
      : this.exchangeRateService.getRateIndex(froms, target, start, end);
  }

  /**
   * Compute realized + unrealized capital gains per (account, security, month)
   * across the requested window. Replays the user's full investment history
   * to derive cost basis and quantities, then snapshots the position at each
   * month boundary using historical close prices to capture mark-to-market
   * changes alongside any realized gains from SELLs in the month.
   *
   * Quantities are snapshotted at each month boundary; market values use the
   * last available close on or before the snapshot date converted to the
   * holding account's currency at the latest exchange rate. BUYs/SELLs use
   * their stored historical exchange rate (matching `calculateRealizedGains`).
   * Months with no holding and no activity are omitted from the result.
   */
  async calculateCapitalGainsByMonth(
    userId: string,
    opts: {
      accountIds?: string[];
      startDate: string;
      endDate: string;
      defaultCurrency?: string;
    },
  ): Promise<CapitalGainEntry[]> {
    const { startDate, endDate } = opts;
    if (!startDate || !endDate || startDate > endDate) return [];
    const periods = enumerateMonths(startDate, endDate);
    if (periods.length === 0) return [];
    return this.calculateCapitalGainsForPeriods(userId, opts, periods);
  }

  /**
   * Compute realized + unrealized capital gains per (account, security, day)
   * across the requested window. Identical to calculateCapitalGainsByMonth but
   * snapshotted at daily rather than monthly boundaries. The `month` field on
   * each returned CapitalGainEntry holds a YYYY-MM-DD key for the day.
   */
  async calculateCapitalGainsByDay(
    userId: string,
    opts: {
      accountIds?: string[];
      startDate: string;
      endDate: string;
      defaultCurrency?: string;
    },
  ): Promise<CapitalGainEntry[]> {
    const { startDate, endDate } = opts;
    if (!startDate || !endDate || startDate > endDate) return [];
    const periods = enumerateDays(startDate, endDate);
    if (periods.length === 0) return [];
    return this.calculateCapitalGainsForPeriods(userId, opts, periods);
  }

  /**
   * Core capital-gains replay loop shared by calculateCapitalGainsByMonth and
   * calculateCapitalGainsByDay. Replays transaction history and snapshots the
   * position at the boundary of each PeriodBucket. The `month` field on each
   * returned entry is set to the bucket's `key` (YYYY-MM for months, YYYY-MM-DD
   * for days).
   */
  private async calculateCapitalGainsForPeriods(
    userId: string,
    opts: {
      accountIds?: string[];
      startDate: string;
      endDate: string;
      defaultCurrency?: string;
    },
    periods: PeriodBucket[],
  ): Promise<CapitalGainEntry[]> {
    const { accountIds, endDate } = opts;

    // Not filtered by account: a lot transferred in from an account the caller
    // did not ask about still carries its basis (A26-M21), so the carry reads
    // every account's rows and only the groups reported are filtered below.
    const where: FindOptionsWhere<InvestmentTransaction> = { userId };
    where.transactionDate = LessThanOrEqual(endDate);

    // Rows as effects: a VOID transaction moved no shares and no cost.
    where.status = NON_VOID_INVESTMENT_STATUS;

    const fetched = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(InvestmentTransaction).find({
        where,
        relations: ["security", "account"],
        order: INVESTMENT_REPLAY_ORDER,
      }),
    );

    // One replay over every account's rows: a transferred-in lot is priced
    // from its source whichever group is read first, and the groups below read
    // each row's outcome from it instead of folding a basis of their own.
    const { steps } = await this.replayWithRates(userId, fetched);
    // The same history with every position in the reporting currency, under
    // the rule calculateRealizedGains replays it by, so a period's realized
    // gain there is the sum of Realized Gains' figures for its sales.
    const reporting = await resolveUserDefaultCurrency(this.dataSource, userId);
    const inReporting = fetched.some(
      (tx) => (tx.account?.currencyCode ?? reporting) !== reporting,
    )
      ? await this.replayWithRates(userId, fetched, reporting)
      : { steps, unresolved: [] as UnresolvedReplayRate[] };
    const requestedAccounts =
      accountIds && accountIds.length > 0 ? new Set(accountIds) : null;
    const transactions = fetched.filter(
      (tx) => !requestedAccounts || requestedAccounts.has(tx.accountId),
    );

    if (transactions.length === 0) return [];

    const securityIds = [
      ...new Set(
        transactions.filter((t) => t.securityId).map((t) => t.securityId!),
      ),
    ];
    // Every price the fold looks up is on a boundary (the day before a period
    // through its end) or a transfer inside a period, so the closes it needs
    // are those that answer "on or before" for a date in this window.
    const allPrices = await this.getAllPricesForSecurities(securityIds, {
      from: periods[0].priceLookupStart,
      to: periods[periods.length - 1].periodEnd,
    });

    // Group transactions by (account, security)
    type GroupKey = string;
    const groups = new Map<
      GroupKey,
      {
        accountId: string;
        accountName: string | null;
        accountCurrencyCode: string | null;
        securityId: string;
        symbol: string | null;
        securityName: string | null;
        securityCurrencyCode: string | null;
        /** What `isOptionPastExpiry` reads: an expired option has no boundary price. */
        security: ExpiringSecurity | null;
        txs: InvestmentTransaction[];
      }
    >();
    for (const tx of transactions) {
      if (!tx.securityId) continue;
      const groupKey = `${tx.accountId}:${tx.securityId}`;
      let group = groups.get(groupKey);
      if (!group) {
        group = {
          accountId: tx.accountId,
          accountName: tx.account?.name ?? null,
          accountCurrencyCode: tx.account?.currencyCode ?? null,
          securityId: tx.securityId,
          symbol: tx.security?.symbol ?? null,
          securityName: tx.security?.name ?? null,
          securityCurrencyCode: tx.security?.currencyCode ?? null,
          security: tx.security ?? null,
          txs: [],
        };
        groups.set(groupKey, group);
      }
      group.txs.push(tx);
    }

    // Every account-currency boundary and transfer asks for its own date's rate
    // from the security's currency into the account's. That history is loaded
    // once per account currency for the window, as the reporting fold below
    // loads its own, rather than looked up a date at a time: a daily report
    // over a year asked one query per boundary date per pair.
    const accountPairs = new Map<string, Set<string>>();
    for (const group of groups.values()) {
      const from = group.securityCurrencyCode;
      const to = group.accountCurrencyCode;
      if (!from || !to || from === to) continue;
      const froms = accountPairs.get(to) ?? new Set<string>();
      froms.add(from);
      accountPairs.set(to, froms);
    }
    const accountIndexes = new Map<
      string,
      { froms: Set<string>; index: RateIndex }
    >();
    for (const [to, froms] of accountPairs) {
      accountIndexes.set(to, {
        froms,
        index: await this.exchangeRateService.getRateIndex(
          froms,
          to,
          periods[0].priceLookupStart,
          periods[periods.length - 1].periodEnd,
        ),
      });
    }

    // Cache FX rates: (securityCurrency -> accountCurrency, on a given date),
    // for a pair no loaded index covers.
    const fxCache = new Map<string, FxConversion | null>();
    // `null` when the pair has no rate. This used to end `: 1`, valuing a
    // foreign security's period start and end as though its currency were the
    // account's (audit P5-009). Rate 1 only when the codes are equal -- a
    // missing code is unknown, and the lookup is the one bounded door rather
    // than two unbounded latest-rate reads with a hand-rolled reciprocal.
    //
    // The rate is resolved AT THE BOUNDARY'S OWN DATE in historical mode -- the
    // newest observation on or before that date within FX_MAX_RATE_AGE_DAYS,
    // never a future rate and never today's (INV-FX-001, docs/time-series-
    // contract.md sections 2 and 4). Resolving once at todayYMD() in `live` mode
    // priced every historical boundary of every period at one rate, so the
    // report reads a currency's move over the window as no move at all. The
    // cache is keyed by date so a portfolio holding one pair still resolves each
    // distinct boundary date once.
    const fxRate = async (
      from: string | null,
      to: string | null,
      onDate: string,
    ): Promise<FxConversion | null> => {
      if (!from || !to) return null;
      if (from === to) return FxConversion.identity(1);
      const indexed = accountIndexes.get(to);
      if (indexed?.froms.has(from)) {
        return FxConversion.fromRateResolution(
          1,
          resolveIndexedRate(indexed.index, from, to, onDate),
        );
      }
      const cacheKey = `${from}->${to}@${onDate}`;
      const cached = fxCache.get(cacheKey);
      if (cached !== undefined) return cached;
      const resolved = await this.exchangeRateService.resolveStoredRate(
        from,
        to,
        onDate,
        { mode: "historical" },
      );
      // The absence is cached too, so a portfolio holding many securities in
      // one unrated currency resolves that pair once per date instead of per
      // group.
      const conversion = FxConversion.fromRateResolution(1, resolved);
      fxCache.set(cacheKey, conversion);
      return conversion;
    };

    // Every reporting-currency boundary and transfer asks for its own date's
    // rate into one currency, so that history is loaded once for the window
    // (the reporting replay's rule) rather than looked up a day at a time.
    const securityCurrencies = new Set(
      [...groups.values()]
        .map((group) => group.securityCurrencyCode)
        .filter((code): code is string => !!code && code !== reporting),
    );
    const reportingIndex =
      securityCurrencies.size === 0
        ? null
        : await this.exchangeRateService.getRateIndex(
            securityCurrencies,
            reporting,
            periods[0].priceLookupStart,
            periods[periods.length - 1].periodEnd,
          );
    const fxRateRep = async (
      from: string | null,
      onDate: string,
    ): Promise<FxConversion | null> =>
      reportingIndex === null || !from || from === reporting
        ? fxRate(from, reporting, onDate)
        : FxConversion.fromRateResolution(
            1,
            resolveIndexedRate(reportingIndex, from, reporting, onDate),
          );

    // A boundary's market value in the account's currency. A zero position is
    // worth zero on any date and needs no rate; a held position with no accepted
    // price on or before the boundary is UNKNOWN (`null`), never zero; otherwise
    // the security-currency value is converted at the FX accepted for the
    // boundary's own date.
    const boundaryValue = async (
      quantity: number,
      rawPrice: number | null,
      onDate: string,
      securityCurrencyCode: string | null,
      /** The account's currency (`reporting` for the reporting fold). */
      accountCurrencyCode: string | null,
      inReportingFold = false,
    ): Promise<FxConversion | null> => {
      if (Math.abs(quantity) < COST_BASIS_QUANTITY_TOLERANCE) {
        return FxConversion.identity(0);
      }
      if (rawPrice === null) return null;
      const fx = inReportingFold
        ? await fxRateRep(securityCurrencyCode, onDate)
        : await fxRate(securityCurrencyCode, accountCurrencyCode, onDate);
      return fx?.withAmount(quantity * rawPrice) ?? null;
    };

    const results: CapitalGainEntry[] = [];

    for (const group of groups.values()) {
      const txs = group.txs;
      // The pairs this position lacks on its own dates, read once when needed.
      let missingPairsOfPosition: string[] | undefined;
      let quantity = 0;
      let txIdx = 0;

      // Rows strictly before the first period only seed the position.
      while (
        txIdx < txs.length &&
        txs[txIdx].transactionDate < periods[0].periodStart
      ) {
        quantity = steps.get(txs[txIdx])?.quantity ?? quantity;
        txIdx++;
      }

      for (const { key: periodKey, periodEnd, priceLookupStart } of periods) {
        const startQuantity = quantity;
        // The start value uses the FX accepted for the day BEFORE the period's
        // start (priceLookupStart), where the position was carried into the
        // period; the end value uses the FX accepted for periodEnd. A held
        // position with no price on a boundary makes that boundary unknown, and
        // an unconvertible currency does the same -- the rate is 1 only when the
        // two currencies are the same.
        const startPrice = this.lookupPrice(
          group.securityId,
          priceLookupStart,
          allPrices,
          group.security,
        );
        const startValue = await boundaryValue(
          startQuantity,
          startPrice,
          priceLookupStart,
          group.securityCurrencyCode,
          group.accountCurrencyCode,
        );
        const startValueRep = await boundaryValue(
          startQuantity,
          startPrice,
          priceLookupStart,
          group.securityCurrencyCode,
          reporting,
          true,
        );

        // The period's flows in the account's currency, and the same flows in
        // the reporting currency. `buys` and `sells` (and so the total gain)
        // are complete only when every flow could state its amount and no share
        // arrived or left with no cost or proceeds; the realized gain only when
        // no disposal drew on an unknown basis.
        const flows = emptyFlows();
        const flowsRep = emptyFlows();
        // The rates the reporting figures lack, named for the reader.
        const missingRep = new Set<string>();
        // A figure the reporting replay could not state: the pairs this
        // position lacks on its own dates, as Realized Gains names them.
        const lacksReplayRate = () => {
          missingPairsOfPosition ??= positionMissingPairs(
            `${group.accountId}:${group.securityId}`,
            fetched,
            inReporting.unresolved,
          );
          const pairs = missingPairsOfPosition;
          if (pairs.length === 0) {
            missingRep.add(`${group.accountCurrencyCode ?? "?"}->${reporting}`);
          }
          for (const pair of pairs) missingRep.add(pair);
        };
        const addAcquired = (
          into: PeriodFlows,
          cost: number | null | undefined,
        ) => {
          if (cost === null || cost === undefined) into.flowsComplete = false;
          else into.buys.addConverted(cost);
        };

        // A row's shares as a flow at the market price on its date, in both
        // currencies: unknown where the price or the rate is.
        const addMarketFlow = async (
          tx: InvestmentTransaction,
          inbound: boolean,
        ) => {
          const price = this.lookupPrice(
            group.securityId,
            tx.transactionDate,
            allPrices,
            group.security,
          );
          const units = Math.abs(Number(tx.quantity) || 0);
          for (const [into, target] of [
            [flows, group.accountCurrencyCode],
            [flowsRep, reporting],
          ] as const) {
            const fx =
              into === flowsRep
                ? await fxRateRep(
                    group.securityCurrencyCode,
                    tx.transactionDate,
                  )
                : await fxRate(
                    group.securityCurrencyCode,
                    target,
                    tx.transactionDate,
                  );
            if (price === null || fx === null) {
              into.flowsComplete = false;
              if (price !== null && into === flowsRep) {
                missingRep.add(
                  `${group.securityCurrencyCode ?? "?"}->${reporting}`,
                );
              }
              continue;
            }
            const flow = fx.withAmount(units * price);
            if (inbound) into.buys.addConverted(flow);
            else into.sells.addConverted(flow);
          }
        };

        while (txIdx < txs.length && txs[txIdx].transactionDate <= periodEnd) {
          const tx = txs[txIdx];
          const step = steps.get(tx);
          const stepRep = inReporting.steps.get(tx);
          txIdx++;
          if (!step) continue;
          quantity = step.quantity;

          switch (baseInvestmentAction(tx.action)) {
            case InvestmentAction.BUY:
            case InvestmentAction.REINVEST:
              // A cover of a short (spec money-investment-activities 2.1): its
              // cost is money the period spent, as a purchase's is, and the
              // gain it realizes is the credit relieved less that cost. Units
              // bought beyond the short are an ordinary acquisition.
              if (step.coverCost !== undefined) {
                addAcquired(flows, step.coverCost);
                addAcquired(flowsRep, stepRep?.coverCost);
                if (step.acquired !== undefined) {
                  addAcquired(flows, step.acquired);
                  addAcquired(flowsRep, stepRep?.acquired);
                }
                const cover = step.disposal;
                if (cover) {
                  if (cover.realizedGain === null) {
                    flows.realizedKnown = false;
                  } else {
                    flows.realized.addConverted(cover.realizedGain);
                    flows.knownRealized.addConverted(cover.realizedGain);
                  }
                  const gain = disposalInReporting(
                    cover,
                    stepRep?.disposal,
                  ).realizedGain;
                  if (gain === null) {
                    flowsRep.realizedKnown = false;
                    if (cover.realizedGain !== null) lacksReplayRate();
                  } else {
                    flowsRep.realized.addConverted(gain);
                    flowsRep.knownRealized.addConverted(gain);
                  }
                }
                break;
              }
              // Commission included: it is money the period spent acquiring,
              // so leaving it out of `buys` also inflated the period's
              // capital gain by the same amount it understated the basis.
              // An exercise's stock leg spent only its cash: the option basis
              // in its cost crossed no boundary (stock-options 6.3).
              addAcquired(flows, cashFlowOf(step.acquired, step));
              addAcquired(flowsRep, cashFlowOf(stepRep?.acquired, stepRep));
              if (step.acquired != null && stepRep?.acquired == null) {
                lacksReplayRate();
              }
              break;
            // A transfer is not a realised event: the leg is a flow at the
            // market value on its date, so the move changes neither account's
            // capital gain. Booking carried basis on one leg only (or none)
            // read the move as a loss in the source and a gain in the
            // destination. An unpriced or unconvertible leg is an unknown flow.
            case InvestmentAction.TRANSFER_IN:
            case InvestmentAction.TRANSFER_OUT:
              await addMarketFlow(
                tx,
                baseInvestmentAction(tx.action) ===
                  InvestmentAction.TRANSFER_IN,
              );
              break;
            case InvestmentAction.SELL:
            case InvestmentAction.RETURN_OF_CAPITAL: {
              // A return of capital is capital coming back out, so it nets
              // against the value change as a sale's proceeds do, and only
              // what exceeds the basis is realized.
              // A short sale's proceeds for the units it sold short arrived in
              // cash but realized nothing: a flow, held against the short
              // until it is covered.
              if (step.shortProceeds !== undefined) {
                if (step.shortProceeds === null) flows.flowsComplete = false;
                else flows.sells.addConverted(step.shortProceeds);
                if (stepRep?.shortProceeds == null) {
                  flowsRep.flowsComplete = false;
                  if (step.shortProceeds !== null) lacksReplayRate();
                } else {
                  flowsRep.sells.addConverted(stepRep.shortProceeds);
                }
              }
              const disposal = step.disposal;
              if (!disposal) break;
              // Its cash, not the option basis an exercise's stock leg also
              // realizes (stock-options 6.3).
              const cashProceeds = cashFlowOf(disposal.proceeds, step) ?? null;
              if (cashProceeds === null) flows.flowsComplete = false;
              else flows.sells.addConverted(cashProceeds);
              if (disposal.realizedGain === null) {
                flows.realizedKnown = false;
              } else {
                flows.realized.addConverted(disposal.realizedGain);
                flows.knownRealized.addConverted(disposal.realizedGain);
              }

              const reported = stepRep?.disposal;
              const reportedCash = cashFlowOf(reported?.proceeds, stepRep);
              if (reportedCash == null) {
                flowsRep.flowsComplete = false;
                if (cashProceeds !== null) lacksReplayRate();
              } else {
                flowsRep.sells.addConverted(reportedCash);
              }
              // The sale's gain as Realized Gains states it; a return of
              // capital the basis absorbed realized nothing, and is not one of
              // its rows.
              const absorbedReturn =
                baseInvestmentAction(tx.action) ===
                  InvestmentAction.RETURN_OF_CAPITAL &&
                disposal.proceeds !== null &&
                disposal.proceeds - disposal.basisRelieved <= 0;
              // Unknown where the account's own gain is: a basis gap is
              // a gap in every currency.
              const gain =
                disposal.realizedGain === null
                  ? null
                  : absorbedReturn
                    ? 0
                    : disposalInReporting(disposal, reported).realizedGain;
              if (gain === null) {
                flowsRep.realizedKnown = false;
                if (disposal.realizedGain !== null) lacksReplayRate();
              } else {
                flowsRep.realized.addConverted(gain);
                flowsRep.knownRealized.addConverted(gain);
              }
              break;
            }
            case InvestmentAction.EXPIRATION: {
              // An expired option closes at zero with no cash: no flow, and
              // the gain the replay realized (minus a long's basis, a written
              // position's credit; stock-options SO-2).
              const expired = step.disposal;
              if (!expired) break;
              if (expired.realizedGain === null) {
                flows.realizedKnown = false;
              } else {
                flows.realized.addConverted(expired.realizedGain);
                flows.knownRealized.addConverted(expired.realizedGain);
              }
              const gain =
                expired.realizedGain === null
                  ? null
                  : disposalInReporting(expired, stepRep?.disposal)
                      .realizedGain;
              if (gain === null) {
                flowsRep.realizedKnown = false;
                if (expired.realizedGain !== null) lacksReplayRate();
              } else {
                flowsRep.realized.addConverted(gain);
                flowsRep.knownRealized.addConverted(gain);
              }
              break;
            }
            case InvestmentAction.ADD_SHARES:
            case InvestmentAction.REMOVE_SHARES:
              // A priced Add Shares is capital put in at the market value on
              // its date, as a TRANSFER_IN is: its stated cost is the basis,
              // not the inflow, so the period's gain starts from the value.
              if (!isUnknownCostShareMovement(tx)) {
                await addMarketFlow(tx, true);
                break;
              }
              // Shares that arrived or left with no cost or proceeds: the value
              // change is not a gain.
              if ((Number(tx.quantity) || 0) !== 0) {
                flows.flowsComplete = false;
                flowsRep.flowsComplete = false;
              }
              break;
            default:
              break;
          }
        }

        const endQuantity = quantity;
        const endPrice = this.lookupPrice(
          group.securityId,
          periodEnd,
          allPrices,
          group.security,
        );
        const endValue = await boundaryValue(
          endQuantity,
          endPrice,
          periodEnd,
          group.securityCurrencyCode,
          group.accountCurrencyCode,
        );
        const endValueRep = await boundaryValue(
          endQuantity,
          endPrice,
          periodEnd,
          group.securityCurrencyCode,
          reporting,
          true,
        );
        for (const [value, price] of [
          [startValueRep, startPrice],
          [endValueRep, endPrice],
        ] as const) {
          // Priced, and still unknown: the security's pair has no rate.
          if (value === null && price !== null) {
            missingRep.add(
              `${group.securityCurrencyCode ?? "?"}->${reporting}`,
            );
          }
        }

        // Unknown boundary values -- or an incomplete `buys` -- make the
        // capital gain unknown rather than equal to the known cash movements.
        // Each figure the exact difference of its parts, sent unrounded: the
        // page sums them and reads the sum once (INV-REPORT-005). A part that
        // is float residue rather than money (`FxAggregate.sign`) is zero.
        const figure = (agg: FxAggregate): number =>
          agg.sign === 0 ? 0 : agg.unroundedSubtotal;
        const figureOrNull = (agg: FxAggregate | null): number | null =>
          agg === null ? null : figure(agg);
        const gains = (
          start: FxConversion | null,
          end: FxConversion | null,
          period: PeriodFlows,
        ) => {
          let total: FxAggregate | null = null;
          if (start !== null && end !== null && period.flowsComplete) {
            total = new FxAggregate();
            total.addConverted(end);
            total.addConverted(start.negated());
            total.merge(period.sells);
            total.mergeNegated(period.buys);
          }
          const realized = period.realizedKnown ? period.realized : null;
          const unrealized =
            total === null || realized === null
              ? null
              : FxAggregate.difference(total, realized);
          return { total, realized, unrealized };
        };
        const account = gains(startValue, endValue, flows);
        const inRep = gains(startValueRep, endValueRep, flowsRep);

        const hasActivity =
          flows.buys.sign !== 0 ||
          flows.sells.sign !== 0 ||
          flows.realized.sign !== 0 ||
          !flows.flowsComplete ||
          !flows.realizedKnown ||
          startQuantity !== 0 ||
          endQuantity !== 0;
        if (!hasActivity) continue;

        results.push({
          month: periodKey,
          accountId: group.accountId,
          accountName: group.accountName,
          accountCurrencyCode: group.accountCurrencyCode,
          securityId: group.securityId,
          symbol: group.symbol,
          securityName: group.securityName,
          securityCurrencyCode: group.securityCurrencyCode,
          startQuantity,
          endQuantity,
          ...capitalGainReadings(startValue, endValue, account.total),
          buys: figure(flows.buys),
          sells: figure(flows.sells),
          realizedGain: figureOrNull(account.realized),
          realizedGainComplete: flows.realizedKnown,
          realizedGainKnownSubtotal: flows.realizedKnown
            ? null
            : figure(flows.knownRealized),
          unrealizedGain: figureOrNull(account.unrealized),
          inReportingCurrency: {
            currency: reporting,
            ...capitalGainReadings(startValueRep, endValueRep, inRep.total),
            realizedGain: figureOrNull(inRep.realized),
            realizedGainKnownSubtotal: figure(flowsRep.knownRealized),
            unrealizedGain: figureOrNull(inRep.unrealized),
            missingRatePairs: [...missingRep].sort(),
          },
        });
      }
    }

    return results;
  }

  /**
   * The value of each bond-linked holding from its own account's lots, keyed
   * `accountId:securityId`; null is unpriced (see `bondHoldingValue`). Only
   * linked holdings in a non-zero quantity have an entry. One `valueByAccount`
   * call per linked security, on the person's financial today unless `asOf` is
   * given. Every surface that shows a per-account value of a holding reads it
   * here, so none of them multiplies a quantity by the program-wide blend.
   * `prices` is the caller's price per security: a holding of a series the
   * engine does not price (a marketable coupon security) is worth that price
   * times its quantity, and unpriced without one (INV-BOND-005, INV-BOND-010).
   */
  async valueBondHoldings(
    userId: string,
    holdings: readonly BondHoldingRef[],
    prices: ReadonlyMap<string, number>,
    asOf?: string,
  ): Promise<Map<string, { marketValue: number; unitPrice: number } | null>> {
    const valued = await this.valueLinkedSecurities(userId, holdings, asOf);
    const values = new Map<
      string,
      { marketValue: number; unitPrice: number } | null
    >();
    for (const h of holdings) {
      const quantity = Number(h.quantity);
      if (!h.security?.bondProgramId || Math.abs(quantity) < 0.0001) continue;
      values.set(
        `${h.accountId}:${h.securityId}`,
        this.ownLotsValue(
          h,
          quantity,
          valued.get(h.securityId),
          prices.get(h.securityId),
        ),
      );
    }
    return values;
  }

  /**
   * The per-account lot values of every bond-linked security held in a non-zero
   * quantity, one `valueByAccount` call per security. A security whose valuation
   * throws maps to `null` (every holding of it is unpriced); the portfolio is
   * not failed for it.
   */
  private async valueLinkedSecurities(
    userId: string,
    holdings: readonly BondHoldingRef[],
    asOf?: string,
  ): Promise<Map<string, SecurityValueByAccount | null>> {
    const linked = new Set(
      holdings
        .filter(
          (h) =>
            h.security?.bondProgramId && Math.abs(Number(h.quantity)) >= 0.0001,
        )
        .map((h) => h.securityId),
    );
    const values = new Map<string, SecurityValueByAccount | null>();
    for (const securityId of linked) {
      try {
        values.set(
          securityId,
          await this.bondValuationService.valueByAccount(
            userId,
            securityId,
            asOf,
          ),
        );
      } catch (error) {
        this.logger.warn(
          `Bond valuation of security ${securityId} failed; its holdings are unpriced: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        values.set(securityId, null);
      }
    }
    return values;
  }

  /**
   * One holding's value (`bondHoldingValue`), or null (unpriced) when the
   * valuation failed, the lots are unknowable, any lot has no gross value, the
   * lots' bond count is not the holding's quantity (never price a different
   * quantity) or a traded series has no price. The unit price is the value per
   * bond.
   */
  private ownLotsValue(
    h: BondHoldingRef,
    quantity: number,
    valued: SecurityValueByAccount | null | undefined,
    price: number | undefined,
  ): { marketValue: number; unitPrice: number } | null {
    const own = bondHoldingValue(valued, h.accountId, quantity, price);
    if ("unpriced" in own) {
      if (own.unpriced === "QUANTITY_MISMATCH") {
        this.logger.warn(
          `Holding ${h.id} of bond security ${h.securityId} has quantity ${quantity} but its account's lots count a different number of bonds; left unpriced`,
        );
      }
      return null;
    }
    return {
      marketValue: Number(own.marketValue),
      unitPrice: Number(own.unitPrice),
    };
  }

  /**
   * Fetch holdings for the given account IDs, compute per-holding market value,
   * gain/loss, and accumulate totals (converted to defaultCurrency).
   *
   * Each holding is also annotated with `costBasisAccountCurrency`, the
   * historical cost basis in the holding account's currency derived from the
   * exchange rates stored on the original BUY transactions. Holdings that lack
   * matching transaction history (e.g. imported positions) fall back to
   * converting the current security-currency cost basis with the latest rate.
   *
   * @param getLatestPrices - callback to fetch latest prices by security IDs
   * Returns the enriched holdings array plus the converted totals.
   */
  async calculateHoldingsWithValues(
    userId: string,
    holdingsAccountIds: string[],
    defaultCurrency: string,
    rateCache: FxRateCache,
    getLatestPrices: (securityIds: string[]) => Promise<Map<string, number>>,
    /** The reporting currency's places, which every total below is read at. */
    places: number,
  ): Promise<{
    holdings: Holding[];
    holdingsWithValues: HoldingWithMarketValue[];
    totalCostBasis: number;
    totalHoldingsValue: number;
    /**
     * False when a holding could not be converted into the reporting currency,
     * which makes the two totals above subtotals of what did convert. A missing
     * rate used to be applied as 1:1 (audit P5-009); see
     * docs/specs/fx-conversion-completeness.md.
     */
    fxComplete: boolean;
    missingRatePairs: string[];
    /**
     * False when a held position has no current price.
     *
     * A separate dimension from `fxComplete`, and it was missing entirely: an
     * unpriced holding was skipped out of `holdingsValueTotal` without recording a
     * gap, so a portfolio holding 10 priced shares and 5 unpriced ones reported a
     * confident `totalHoldingsValue` of the priced 100 with `fxComplete: true` --
     * a subtotal under a total's name, which section 1 of the financial
     * calculation contract exists to forbid (recheck RR3-004). Unknown is not
     * absent and not zero.
     */
    pricesComplete: boolean;
    /** Securities held in a non-zero quantity with no current price. */
    unpricedSecurityIds: string[];
    /**
     * The gain's two sides, over the SAME holdings: the cost and the value of
     * each holding whose value joined `totalHoldingsValue` and whose cost
     * converted. `totalHoldingsValue - totalCostBasis` charged the cost of an
     * unpriced holding against a value that never included it (A26-M38).
     */
    gainCostBasis: number;
    gainMarketValue: number;
    /**
     * `gainMarketValue` less `gainCostBasis`, taken before either is rounded
     * and rounded once (docs/specs/report-rounding-and-aggregation.md rule 2),
     * so it is the single rounding of the gain, never the difference of two
     * readings.
     */
    gainLoss: number;
    /**
     * The converted cost of the holdings left out of the gain because they have
     * no value. The knownSubtotal of what converted; a holding whose cost could
     * not be converted is named by `missingRatePairs`.
     */
    unpricedCostBasis: number;
    /**
     * The aggregates the figures above are read from, for a caller that folds
     * them into a total of its own (the portfolio value: cash and holdings,
     * one rounding) or divides them (the gain's percentage) before anything is
     * rounded (docs/specs/report-rounding-and-aggregation.md rules 2 and 8).
     */
    aggregates: {
      costBasis: FxAggregate;
      holdingsValue: FxAggregate;
      gainCost: FxAggregate;
      gainValue: FxAggregate;
      unpricedCost: FxAggregate;
      /** `holdingsValue` over the accounts net worth counts alone. */
      netWorthHoldingsValue: FxAggregate;
    };
    /** `unpricedSecurityIds` over the accounts net worth counts alone. */
    netWorthUnpricedSecurityIds: string[];
  }> {
    let holdings: Holding[] = [];
    if (holdingsAccountIds.length > 0) {
      holdings = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Holding).find({
          where: { accountId: In(holdingsAccountIds) },
          relations: ["security", "account"],
        }),
      );
    }

    // Get latest prices for all securities in holdings
    const securityIds = [...new Set(holdings.map((h) => h.securityId))];
    const priceMap = await getLatestPrices(securityIds);

    // A bond-linked security spans a whole program, so its price is a blend over
    // the lots of every account; a holding is worth its own account's lots
    // (bond-program-securities.md 2.4). One valuation per linked security.
    const bondValues = await this.valueBondHoldings(userId, holdings, priceMap);

    // Historical cost basis, but only where the replay both knows it and
    // states it in the currency the holding's account keeps its books in.
    // Anything else falls through to the stored average cost below, the same
    // way a holding with no transaction history does.
    const currencyByAccount = new Map(
      holdings
        .filter((h) => h.account?.currencyCode)
        .map((h) => [h.accountId, h.account.currencyCode] as const),
    );
    const quantityByKey = new Map(
      holdings.map(
        (h) => [`${h.accountId}:${h.securityId}`, Number(h.quantity)] as const,
      ),
    );
    // One read of the history for both replays below; the security and
    // account it carries only matter to the reporting-currency one.
    const anyForeignAccount = [...currencyByAccount.values()].some(
      (code) => code !== defaultCurrency,
    );
    const history = await this.holdingsHistory(
      userId,
      holdingsAccountIds,
      anyForeignAccount,
    );
    const historicalCostBasis = await this.knownCostBasesIn(
      userId,
      holdingsAccountIds,
      history,
      currencyByAccount,
      quantityByKey,
    );
    // The same histories in the reporting currency, at each purchase's date,
    // for the accounts kept in another currency.
    const historicalCostBasisDefault = anyForeignAccount
      ? await this.historicalCostBasesInReporting(
          userId,
          history,
          defaultCurrency,
          quantityByKey,
        )
      : new Map<string, DatedReportingCost>();

    const costBasisTotal = new FxAggregate();
    const holdingsValueTotal = new FxAggregate();
    const gainCostTotal = new FxAggregate();
    const gainValueTotal = new FxAggregate();
    const unpricedCostTotal = new FxAggregate();
    const unpricedSecurityIds = new Set<string>();
    // The same value and gaps without the accounts excluded from net worth.
    const netWorthHoldingsValueTotal = new FxAggregate();
    const netWorthUnpricedSecurityIds = new Set<string>();
    const holdingsWithValues: HoldingWithMarketValue[] = [];
    // The person's own day decides which option is past its expiry, the day
    // the price read withheld its close on.
    const today = await withScopedDb(this.dataSource, (m) =>
      userTodayYMD(m, userId),
    );

    for (const h of holdings) {
      if (Math.abs(Number(h.quantity)) < 0.0001) continue;
      // An employee option is in no total (SO-4, INV-OPTION-005).
      if (isUnvaluedSecurity(h.security)) continue;

      const quantity = Number(h.quantity);
      const inNetWorth = !h.account?.excludeFromNetWorth;
      const averageCost = Number(h.averageCost || 0);
      const costBasis = quantity * averageCost;
      // A linked security is never priced from the blend or a stored close:
      // its own lots' value, or unknown.
      const own = h.security.bondProgramId
        ? (bondValues.get(`${h.accountId}:${h.securityId}`) ?? null)
        : null;
      const currentPrice = h.security.bondProgramId
        ? (own?.unitPrice ?? null)
        : (priceMap.get(h.securityId) ?? null);
      const marketValue = h.security.bondProgramId
        ? (own?.marketValue ?? null)
        : currentPrice !== null
          ? quantity * currentPrice
          : null;
      const gainLoss = marketValue !== null ? marketValue - costBasis : null;
      const gainLossPercent =
        gainLoss !== null && costBasis > 0
          ? (gainLoss / costBasis) * 100
          : null;

      const holdingCurrency = h.security.currencyCode;
      const accountCurrency = h.account?.currencyCode ?? holdingCurrency;

      // Prefer the historical cost basis derived from transaction exchange
      // rates; fall back to current-rate conversion when no *usable* one is
      // available -- no transaction history (e.g. holdings imported without
      // it), a history the replay could not price, or a basis denominated in
      // some other account's currency. The stored average cost is the
      // application's other answer for those, and it is at least an answer
      // about this holding in this currency.
      const historicalKey = `${h.accountId}:${h.securityId}`;
      // `null` when the holding's basis currency has no rate into the account
      // currency: unknown, not "the same number". The row carries the null so a
      // consumer sees an unavailable basis instead of an unconverted one.
      let costBasisAccountCurrency: number | null | undefined =
        historicalCostBasis.get(historicalKey);
      if (costBasisAccountCurrency === undefined) {
        costBasisAccountCurrency = exactReading(
          await this.conversionToDefault(
            costBasis,
            holdingCurrency,
            accountCurrency,
            rateCache,
          ),
        );
      }

      // This holding's cost in the reporting currency, or `null` when a hop has
      // no rate. Kept so the gain can take the cost of exactly the holdings
      // whose value it takes.
      let costBasisDefaultCurrency: number | null = null;
      // The same as the part the totals fold: the exact conversion where this
      // path converts it (INV-REPORT-005), else the dated figure.
      let costBasisDefaultPart: number | FxConversion | null = null;
      // A basis the history states is converted the way it was paid, each
      // purchase at its own date (issue #2106); only a holding with no usable
      // history falls back to today's rate, having no dates to convert at.
      // A foreign account whose history states the basis: the dated figure,
      // or unknown -- never the account-currency basis at today's rate.
      const datedDefault =
        accountCurrency !== defaultCurrency &&
        historicalCostBasis.has(historicalKey)
          ? (historicalCostBasisDefault.get(historicalKey) ?? {
              cost: null,
              missing: null,
            })
          : undefined;
      if (costBasisAccountCurrency === null) {
        // The conversion that failed is holding -> account; record that pair.
        // Filing it under account -> default named a hop that was never
        // attempted -- possibly a pair with a perfectly good rate, or the
        // degenerate `JPY->JPY` -- so the report told the user to fix a rate
        // that was not missing while never naming the one that was.
        costBasisTotal.add(null, holdingCurrency, accountCurrency);
      } else if (datedDefault !== undefined) {
        costBasisDefaultCurrency = datedDefault.cost;
        costBasisDefaultPart = datedDefault.cost;
        costBasisTotal.add(
          datedDefault.cost,
          datedDefault.missing?.from ?? accountCurrency,
          datedDefault.missing?.to ?? defaultCurrency,
        );
      } else {
        const conversion = await this.conversionToDefault(
          costBasisAccountCurrency,
          accountCurrency,
          defaultCurrency,
          rateCache,
        );
        // Read from the exact conversion the totals fold, as the value is.
        costBasisDefaultCurrency = exactReading(conversion);
        costBasisDefaultPart = conversion;
        costBasisTotal.add(conversion, accountCurrency, defaultCurrency);
      }
      // The row's value in the account and reporting currencies, from the SAME
      // rateCache the totals use, so the row and the total it joins share one
      // FX snapshot. `null` when the pair has no rate or the value is unknown;
      // the default-currency figure is exactly this holding's contribution to
      // `holdingsValueTotal` below.
      const marketValueAccountCurrency =
        marketValue === null
          ? null
          : exactReading(
              await this.conversionToDefault(
                marketValue,
                holdingCurrency,
                accountCurrency,
                rateCache,
              ),
            );
      const marketValueDefaultConversion =
        marketValue === null
          ? null
          : await this.conversionToDefault(
              marketValue,
              holdingCurrency,
              defaultCurrency,
              rateCache,
            );
      // The row's figure leaves unrounded, read from the same exact
      // conversion the totals fold.
      const marketValueDefaultCurrency = exactReading(
        marketValueDefaultConversion,
      );
      if (marketValue !== null) {
        holdingsValueTotal.add(
          marketValueDefaultConversion,
          holdingCurrency,
          defaultCurrency,
        );
        if (inNetWorth) {
          netWorthHoldingsValueTotal.add(
            marketValueDefaultConversion,
            holdingCurrency,
            defaultCurrency,
          );
        }
        // The gain takes a holding only when both its value and its cost are
        // in the reporting currency; one without the other is in neither side.
        if (
          marketValueDefaultCurrency !== null &&
          costBasisDefaultCurrency !== null
        ) {
          gainValueTotal.addConverted(
            marketValueDefaultConversion ?? marketValueDefaultCurrency,
          );
          gainCostTotal.addConverted(
            costBasisDefaultPart ?? costBasisDefaultCurrency,
          );
        }
      } else {
        // The position is held and its value is unknown. Recorded rather than
        // silently dropped, so the total can say it is a subtotal.
        unpricedSecurityIds.add(h.securityId);
        if (inNetWorth) netWorthUnpricedSecurityIds.add(h.securityId);
        // Its cost is not part of the gain; it is reported apart so a reader
        // sees how much cost the gain leaves out.
        if (costBasisDefaultCurrency !== null) {
          unpricedCostTotal.addConverted(
            costBasisDefaultPart ?? costBasisDefaultCurrency,
          );
        }
      }

      holdingsWithValues.push({
        id: h.id,
        accountId: h.accountId,
        securityId: h.securityId,
        symbol: h.security.symbol,
        name: h.security.name,
        securityType: h.security.securityType || "STOCK",
        currencyCode: holdingCurrency,
        quantity,
        averageCost,
        costBasis,
        costBasisAccountCurrency,
        currentPrice,
        marketValue,
        marketValueAccountCurrency,
        marketValueDefaultCurrency,
        gainLoss,
        gainLossPercent,
        contractSize: h.security.contractSize ?? null,
        expirationDate: h.security.expirationDate ?? null,
        expiredOpenOption: isExpiredOpenOption(h.security, quantity, today),
      });
    }

    const missingRatePairs = [
      ...new Set([
        ...costBasisTotal.missingPairs,
        ...holdingsValueTotal.missingPairs,
      ]),
    ].sort();
    if (missingRatePairs.length > 0) {
      this.logger.warn(
        `Portfolio totals omit holdings with no exchange rate (${missingRatePairs.join(", ")}); the returned totals are subtotals`,
      );
    }
    if (unpricedSecurityIds.size > 0) {
      this.logger.warn(
        `Portfolio totals omit ${unpricedSecurityIds.size} held position(s) with no current price; the returned totals are subtotals`,
      );
    }

    return {
      holdings,
      holdingsWithValues,
      totalCostBasis: costBasisTotal.knownSubtotalAt(places),
      totalHoldingsValue: holdingsValueTotal.knownSubtotalAt(places),
      fxComplete: missingRatePairs.length === 0,
      missingRatePairs,
      pricesComplete: unpricedSecurityIds.size === 0,
      unpricedSecurityIds: [...unpricedSecurityIds].sort(),
      gainCostBasis: gainCostTotal.knownSubtotalAt(places),
      gainMarketValue: gainValueTotal.knownSubtotalAt(places),
      gainLoss: FxAggregate.difference(
        gainValueTotal,
        gainCostTotal,
      ).knownSubtotalAt(places),
      unpricedCostBasis: unpricedCostTotal.knownSubtotalAt(places),
      aggregates: {
        costBasis: costBasisTotal,
        holdingsValue: holdingsValueTotal,
        gainCost: gainCostTotal,
        gainValue: gainValueTotal,
        unpricedCost: unpricedCostTotal,
        netWorthHoldingsValue: netWorthHoldingsValueTotal,
      },
      netWorthUnpricedSecurityIds: [...netWorthUnpricedSecurityIds].sort(),
    };
  }

  // ---------------------------------------------------------------------------
  // Account grouping
  // ---------------------------------------------------------------------------

  /**
   * Sort holdings by market value descending (nulls last).
   */
  private sortHoldings(
    items: HoldingWithMarketValue[],
  ): HoldingWithMarketValue[] {
    return items.sort((a, b) => {
      if (a.marketValue === null && b.marketValue === null) return 0;
      if (a.marketValue === null) return 1;
      if (b.marketValue === null) return -1;
      return b.marketValue - a.marketValue;
    });
  }

  /**
   * Group enriched holdings by account, attaching cash balances and net-invested
   * figures. Returns an array of AccountHoldings sorted by total market value.
   */
  /**
   * Cost basis, market value and gain for one account, in that account's own
   * currency, with the completeness of each component.
   *
   * Written once and called from both the brokerage and standalone loops: the two
   * had the identical fold with a different currency variable, and the account-level
   * completeness fix would otherwise have gone into one of them (recheck RR3-005,
   * and the repo's rule that a predicate deciding which row counts is written once).
   *
   * The gaps are returned rather than only logged. The top-level totals convert each
   * security straight into the user's default currency, which is a *different*
   * conversion path -- so a portfolio can be complete at the top while a JPY
   * account's own total is missing EUR->JPY entirely, and a consumer reading the
   * nested figure has no way to know from the global flag.
   *
   * Each figure is read once at `places`, the account currency's display
   * places, except the market value, read at `marketValuePlaces` (the
   * currency's money precision): the Accounts page and the dashboard still
   * add it across accounts, and a sum of display readings would be coarser
   * than the one they took before. The gain's percentage divides the
   * unrounded figures (rule 8).
   */
  private async accountTotals(
    accountHoldings: HoldingWithMarketValue[],
    accountCurrency: string,
    rateCache: FxRateCache,
    places: number,
    marketValuePlaces: number,
  ): Promise<{
    totalCostBasis: number;
    totalMarketValue: number;
    /** `totalMarketValue` unrounded, for a page that adds it across accounts. */
    unroundedMarketValue: number;
    totalGainLoss: number;
    totalGainLossPercent: number;
    /** Cost of the holdings the gain is over: those with a value that converted. */
    gainCostBasis: number;
    /** Cost of the holdings left out of the gain for having no value. */
    unpricedCostBasis: number;
    fxComplete: boolean;
    missingRatePairs: string[];
    pricesComplete: boolean;
    unpricedSecurityIds: string[];
    unpricedHoldingsCount: number;
    valuationComplete: boolean;
    /** The exact sums the figures above are read from. */
    aggregates: {
      costBasis: FxAggregate;
      marketValue: FxAggregate;
      gainValue: FxAggregate;
      gainCost: FxAggregate;
    };
  }> {
    const costBasisAgg = new FxAggregate();
    const marketValueAgg = new FxAggregate();
    const gainCostAgg = new FxAggregate();
    const gainValueAgg = new FxAggregate();
    const unpricedCostAgg = new FxAggregate();
    const unpriced = new Set<string>();
    let unpricedHoldingsCount = 0;

    for (const h of accountHoldings) {
      // A holding whose basis could not be denominated in this account's currency
      // is recorded as a gap, not added as though it already were.
      costBasisAgg.add(
        h.costBasisAccountCurrency,
        h.currencyCode,
        accountCurrency,
      );
      // An unpriced holding is unknown, not zero: `?? 0` folded it in as free and
      // the account total then read like a complete valuation of a position nobody
      // could value.
      if (h.marketValue === null) {
        unpriced.add(h.securityId);
        unpricedHoldingsCount += 1;
        // Its cost is not part of the gain; it is reported apart.
        if (h.costBasisAccountCurrency !== null) {
          unpricedCostAgg.addConverted(h.costBasisAccountCurrency);
        }
        continue;
      }
      const valueInAccountCurrency = await this.conversionToDefault(
        h.marketValue,
        h.currencyCode,
        accountCurrency,
        rateCache,
      );
      marketValueAgg.add(
        valueInAccountCurrency,
        h.currencyCode,
        accountCurrency,
      );
      // The gain takes the value and the cost of the same holdings only.
      if (
        valueInAccountCurrency !== null &&
        h.costBasisAccountCurrency !== null
      ) {
        gainValueAgg.addConverted(valueInAccountCurrency);
        gainCostAgg.addConverted(h.costBasisAccountCurrency);
      }
    }

    const missingRatePairs = [
      ...new Set([
        ...costBasisAgg.missingPairs,
        ...marketValueAgg.missingPairs,
      ]),
    ].sort();
    if (missingRatePairs.length > 0) {
      this.logger.warn(
        `Account totals omit holdings with no exchange rate (${missingRatePairs.join(", ")}); the returned totals and gain are subtotals`,
      );
    }

    const totalCostBasis = costBasisAgg.knownSubtotalAt(places);
    const totalMarketValue = marketValueAgg.knownSubtotalAt(marketValuePlaces);
    // Value less cost of the SAME holdings (A26-M38): the unpriced holdings' cost
    // is not charged against a value that never included them.
    const gainCostBasis = gainCostAgg.knownSubtotalAt(places);
    // Value less cost before either is rounded, rounded once
    // (docs/specs/report-rounding-and-aggregation.md rule 2).
    const gain = FxAggregate.difference(gainValueAgg, gainCostAgg);

    return {
      totalCostBasis,
      totalMarketValue,
      unroundedMarketValue: marketValueAgg.unroundedSubtotal,
      totalGainLoss: gain.knownSubtotalAt(places),
      totalGainLossPercent:
        gainCostBasis > 0
          ? (gain.unroundedSubtotal / gainCostAgg.unroundedSubtotal) * 100
          : 0,
      gainCostBasis,
      unpricedCostBasis: unpricedCostAgg.knownSubtotalAt(places),
      fxComplete: missingRatePairs.length === 0,
      missingRatePairs,
      pricesComplete: unpriced.size === 0,
      unpricedSecurityIds: [...unpriced].sort(),
      unpricedHoldingsCount,
      valuationComplete: missingRatePairs.length === 0 && unpriced.size === 0,
      aggregates: {
        costBasis: costBasisAgg,
        marketValue: marketValueAgg,
        gainValue: gainValueAgg,
        gainCost: gainCostAgg,
      },
    };
  }

  async buildHoldingsByAccount(
    categorised: CategorisedAccounts,
    holdingsWithValues: HoldingWithMarketValue[],
    effectiveBalances: Map<string, number>,
    investmentFlows: Map<
      string,
      { buys: number; sells: number; income: number }
    >,
    rateCache: FxRateCache,
    /**
     * Filled, when given, with each account's exact sums by account id, for a
     * caller folding several accounts into one figure (INV-REPORT-005).
     */
    exact?: Map<string, AccountExactSums>,
  ): Promise<AccountHoldings[]> {
    // Group holdings by account
    const holdingsByAccountMap = new Map<string, HoldingWithMarketValue[]>();
    for (const holding of holdingsWithValues) {
      const existing = holdingsByAccountMap.get(holding.accountId) || [];
      existing.push(holding);
      holdingsByAccountMap.set(holding.accountId, existing);
    }

    // Each account's figures are read once at its own currency's display
    // places (INV-REPORT-005). What the client used to add -- the account's
    // value with its cash, its cost with its cash -- is sent as figures of
    // its own (`valueWithCash`, `costBasisWithCash`), each the single
    // rounding of its exact parts, and the summary folds several accounts of
    // one currency from `exact` (`accountCurrencyTotals`).
    const placesByCurrency = await reportPlacesOfCodes(
      this.dataSource,
      [...categorised.brokerageAccounts, ...categorised.standaloneAccounts].map(
        (account) => account.currencyCode,
      ),
    );
    const placesOf = (code: string): number => placesByCurrency.get(code) ?? 2;
    // The market value alone keeps the money precision other pages fold it at.
    const moneyPlacesOf = (code: string): number =>
      moneyDecimalsFor(placesByCurrency.get(code));
    const withCash = (
      accountId: string,
      cashBalance: number,
      totals: { aggregates: Omit<AccountExactSums, "cash" | "netInvested"> },
      flows: { buys: number; sells: number; income: number },
      places: number,
    ) => {
      const cash = exactOf([cashBalance]);
      const netInvested = exactOf(netInvestedParts(cashBalance, flows));
      exact?.set(accountId, { cash, netInvested, ...totals.aggregates });
      return {
        valueWithCash: FxAggregate.sum([
          cash,
          totals.aggregates.marketValue,
        ]).knownSubtotalAt(places),
        costBasisWithCash: FxAggregate.sum([
          cash,
          totals.aggregates.costBasis,
        ]).knownSubtotalAt(places),
        netInvested: netInvested.knownSubtotalAt(places),
      };
    };

    const holdingsByAccount: AccountHoldings[] = [];

    // Process brokerage accounts (paired with cash accounts)
    for (const brokerageAccount of categorised.brokerageAccounts) {
      const accountHoldings =
        holdingsByAccountMap.get(brokerageAccount.id) || [];

      // Find the linked cash account
      const linkedCashAccount = categorised.cashAccounts.find(
        (c) =>
          c.linkedAccountId === brokerageAccount.id ||
          brokerageAccount.linkedAccountId === c.id,
      );

      // Calculate account totals. Cost basis uses the historical (stored)
      // exchange rate from each originating transaction, while market value
      // uses the current exchange rate so unrealised gains reflect today's
      // valuation vs. the price actually paid when shares were bought.
      const acctTotals = await this.accountTotals(
        accountHoldings,
        brokerageAccount.currencyCode,
        rateCache,
        placesOf(brokerageAccount.currencyCode),
        moneyPlacesOf(brokerageAccount.currencyCode),
      );

      // Get display name (remove the localized " - Brokerage" suffix if present)
      const accountName = stripBrokerageSuffix(
        brokerageAccount.name,
        brokerageAccount.accountSubType,
      );

      const cashBalance = linkedCashAccount
        ? (effectiveBalances.get(linkedCashAccount.id) ??
          Number(linkedCashAccount.currentBalance))
        : 0;
      const flows = investmentFlows.get(brokerageAccount.id) ?? {
        buys: 0,
        sells: 0,
        income: 0,
      };

      holdingsByAccount.push({
        accountId: brokerageAccount.id,
        accountName,
        currencyCode: brokerageAccount.currencyCode,
        cashAccountId: linkedCashAccount?.id ?? null,
        cashBalance,
        holdings: this.sortHoldings(accountHoldings),
        totalCostBasis: acctTotals.totalCostBasis,
        totalMarketValue: acctTotals.totalMarketValue,
        unroundedMarketValue: acctTotals.unroundedMarketValue,
        unpricedHoldingsCount: acctTotals.unpricedHoldingsCount,
        totalGainLoss: acctTotals.totalGainLoss,
        totalGainLossPercent: acctTotals.totalGainLossPercent,
        gainCostBasis: acctTotals.gainCostBasis,
        unpricedCostBasis: acctTotals.unpricedCostBasis,
        fxComplete: acctTotals.fxComplete,
        missingRatePairs: acctTotals.missingRatePairs,
        pricesComplete: acctTotals.pricesComplete,
        unpricedSecurityIds: acctTotals.unpricedSecurityIds,
        valuationComplete: acctTotals.valuationComplete,
        ...withCash(
          brokerageAccount.id,
          cashBalance,
          acctTotals,
          flows,
          placesOf(brokerageAccount.currencyCode),
        ),
      });
    }

    // Process standalone investment accounts (not paired, cash balance is on the same account)
    for (const standaloneAccount of categorised.standaloneAccounts) {
      const accountHoldings =
        holdingsByAccountMap.get(standaloneAccount.id) || [];

      // Calculate account totals — historical cost basis + current-rate
      // market value, same treatment as brokerage accounts above.
      const acctTotals = await this.accountTotals(
        accountHoldings,
        standaloneAccount.currencyCode,
        rateCache,
        placesOf(standaloneAccount.currencyCode),
        moneyPlacesOf(standaloneAccount.currencyCode),
      );

      const standaloneCashBalance =
        effectiveBalances.get(standaloneAccount.id) ??
        Number(standaloneAccount.currentBalance);
      const standaloneFlows = investmentFlows.get(standaloneAccount.id) ?? {
        buys: 0,
        sells: 0,
        income: 0,
      };

      holdingsByAccount.push({
        accountId: standaloneAccount.id,
        accountName: standaloneAccount.name,
        currencyCode: standaloneAccount.currencyCode,
        cashAccountId: standaloneAccount.id, // Cash is on this same account
        cashBalance: standaloneCashBalance,
        holdings: this.sortHoldings(accountHoldings),
        totalCostBasis: acctTotals.totalCostBasis,
        totalMarketValue: acctTotals.totalMarketValue,
        unroundedMarketValue: acctTotals.unroundedMarketValue,
        unpricedHoldingsCount: acctTotals.unpricedHoldingsCount,
        totalGainLoss: acctTotals.totalGainLoss,
        totalGainLossPercent: acctTotals.totalGainLossPercent,
        gainCostBasis: acctTotals.gainCostBasis,
        unpricedCostBasis: acctTotals.unpricedCostBasis,
        fxComplete: acctTotals.fxComplete,
        missingRatePairs: acctTotals.missingRatePairs,
        pricesComplete: acctTotals.pricesComplete,
        unpricedSecurityIds: acctTotals.unpricedSecurityIds,
        valuationComplete: acctTotals.valuationComplete,
        ...withCash(
          standaloneAccount.id,
          standaloneCashBalance,
          acctTotals,
          standaloneFlows,
          placesOf(standaloneAccount.currencyCode),
        ),
      });
    }

    // Sort accounts by total market value descending
    holdingsByAccount.sort((a, b) => b.totalMarketValue - a.totalMarketValue);

    return holdingsByAccount;
  }

  // ---------------------------------------------------------------------------
  // Allocation
  // ---------------------------------------------------------------------------

  /**
   * Build the portfolio allocation breakdown from sorted holdings and cash.
   *
   * `totalCashValue` is the cash's unrounded value in the reporting currency.
   * Each slice's value is read once at `places`, the reporting currency's own,
   * from the exact sum of its holdings, and each share divides the unrounded
   * values (docs/specs/report-rounding-and-aggregation.md rule 8, section 6).
   */
  async buildAllocation(
    sortedHoldings: HoldingWithMarketValue[],
    holdings: Holding[],
    totalCashValue: number,
    defaultCurrency: string,
    rateCache: FxRateCache,
    places: number,
  ): Promise<AllocationItem[]> {
    const allocation: AllocationItem[] = [];
    const colors = [
      "#3b82f6",
      "#22c55e",
      "#f97316",
      "#8b5cf6",
      "#ec4899",
      "#14b8a6",
      "#eab308",
      "#ef4444",
    ];

    // Consolidate holdings by security so the same security held across
    // multiple accounts appears as a single allocation slice.
    const consolidated = new Map<
      string,
      {
        securityId: string;
        name: string;
        symbol: string;
        currencyCode: string;
        value: FxAggregate;
      }
    >();

    for (const holding of sortedHoldings) {
      if (holding.marketValue === null || holding.marketValue <= 0) continue;
      const originalHolding = holdings.find((h) => h.id === holding.id);
      const holdingCurrency =
        originalHolding?.security?.currencyCode || defaultCurrency;
      const convertedValue = await this.conversionToDefault(
        holding.marketValue,
        holdingCurrency,
        defaultCurrency,
        rateCache,
      );
      // A holding with no rate into the reporting currency cannot be ranked
      // against the others; omitting it is honest, entering it at 1:1 would put
      // it in the wrong place in the list.
      if (convertedValue === null) continue;
      const existing = consolidated.get(holding.securityId);
      if (existing) {
        existing.value.addConverted(convertedValue);
      } else {
        const value = new FxAggregate();
        value.addConverted(convertedValue);
        consolidated.set(holding.securityId, {
          securityId: holding.securityId,
          name: holding.name,
          symbol: holding.symbol,
          currencyCode: holdingCurrency,
          value,
        });
      }
    }

    const consolidatedItems = [...consolidated.values()].sort(
      (a, b) => b.value.unroundedSubtotal - a.value.unroundedSubtotal,
    );

    // Percentages are measured against the sum of the slices actually drawn
    // (positive security values plus positive cash), not the net portfolio
    // value. Using the net value would let a negative cash balance (margin /
    // loan) or a short position shrink the denominator and inflate every
    // slice past 100%; the drawn total always reconciles to ~100%.
    const drawn = new FxAggregate();
    for (const item of consolidatedItems) drawn.merge(item.value);
    if (totalCashValue > 0) drawn.addConverted(totalCashValue);
    const drawnTotal = drawn.unroundedSubtotal;
    const pct = (value: number) =>
      drawnTotal > 0 ? (value / drawnTotal) * 100 : 0;

    if (totalCashValue > 0) {
      allocation.push({
        name: "Cash",
        symbol: null,
        type: "cash",
        value: reportFigure(totalCashValue, places),
        percentage: pct(totalCashValue),
        color: "#6b7280",
        currencyCode: defaultCurrency,
      });
    }

    let colorIndex = 0;
    for (const item of consolidatedItems) {
      allocation.push({
        securityId: item.securityId,
        name: item.name,
        symbol: item.symbol,
        type: "security",
        value: item.value.knownSubtotalAt(places),
        percentage: pct(item.value.unroundedSubtotal),
        color: colors[colorIndex % colors.length],
        currencyCode: item.currencyCode,
      });
      colorIndex++;
    }

    allocation.sort((a, b) => b.value - a.value);
    return allocation;
  }

  /**
   * Build a portfolio "exposure by tag" breakdown from the already-consolidated
   * per-security allocation (values in the default currency) and a per-symbol
   * tag map.
   *
   * Multi-tag handling is option A (overlapping exposure): a security's full
   * value counts once under EACH of its tags, so a holding tagged both "AI" and
   * "All-World" contributes its whole value to both slices. Percentages are of
   * the total portfolio value and can therefore sum to more than 100% -- this is
   * an exposure view, not a strict partition. (Partitioning a multi-tagged
   * holding's value, or charting one tag dimension at a time, are deliberately
   * left as open follow-ups.)
   *
   * Securities with no tags fall into an "Untagged" bucket and cash into a
   * "Cash" bucket, each kept as an explicit slice. A tag's own colour is used
   * when set, otherwise a palette colour is assigned by descending value.
   */
  buildAllocationByTag(
    securityItems: AllocationItem[],
    tagsBySymbol: Map<
      string,
      Array<{ id: string; name: string; color: string | null }>
    >,
    totalCashValue: number,
    defaultCurrency: string,
  ): AllocationItem[] {
    const palette = [
      "#3b82f6",
      "#22c55e",
      "#f97316",
      "#8b5cf6",
      "#ec4899",
      "#14b8a6",
      "#eab308",
      "#ef4444",
    ];

    // Accumulate value per tag (overlapping) and the untagged remainder. A
    // bucket regroups the slices the allocation shows, so it is the exact sum
    // of their values (`sumMoney`), never a float running total.
    const tagBuckets = new Map<
      string,
      { name: string; color: string | null; values: number[] }
    >();
    const untaggedValues: number[] = [];
    // Every security slice that lands on the chart (tagged or not). Their sum,
    // plus positive cash, is the denominator so tag and Untagged slices share
    // one base and reconcile to ~100%.
    const includedValues: number[] = [];

    for (const item of securityItems) {
      if (item.type !== "security" || item.value <= 0) continue;
      includedValues.push(item.value);
      const tags = item.symbol ? (tagsBySymbol.get(item.symbol) ?? []) : [];
      if (tags.length === 0) {
        untaggedValues.push(item.value);
        continue;
      }
      for (const tag of tags) {
        const existing = tagBuckets.get(tag.id);
        if (existing) {
          existing.values.push(item.value);
        } else {
          tagBuckets.set(tag.id, {
            name: tag.name,
            color: tag.color,
            values: [item.value],
          });
        }
      }
    }

    const positiveCash = totalCashValue > 0 ? totalCashValue : 0;
    const drawnTotal = sumMoney([...includedValues, positiveCash], MONEY_SCALE);
    const untaggedValue = sumMoney(untaggedValues, MONEY_SCALE);
    const pct = (value: number) =>
      drawnTotal > 0 ? (value / drawnTotal) * 100 : 0;

    const allocation: AllocationItem[] = [];

    if (totalCashValue > 0) {
      allocation.push({
        name: "Cash",
        symbol: null,
        type: "cash",
        value: totalCashValue,
        percentage: pct(totalCashValue),
        color: "#6b7280",
        currencyCode: defaultCurrency,
      });
    }

    const sortedTags = [...tagBuckets.values()]
      .map(({ values, ...bucket }) => ({
        ...bucket,
        value: sumMoney(values, MONEY_SCALE),
      }))
      .sort((a, b) => b.value - a.value);
    let colorIndex = 0;
    for (const bucket of sortedTags) {
      allocation.push({
        name: bucket.name,
        symbol: null,
        type: "tag",
        value: bucket.value,
        percentage: pct(bucket.value),
        color: bucket.color || palette[colorIndex % palette.length],
        currencyCode: defaultCurrency,
      });
      colorIndex++;
    }

    if (untaggedValue > 0) {
      allocation.push({
        name: "Untagged",
        symbol: null,
        type: "untagged",
        value: untaggedValue,
        percentage: pct(untaggedValue),
        color: "#9ca3af",
        currencyCode: defaultCurrency,
      });
    }

    return allocation;
  }

  /**
   * Portfolio allocation aggregated by the VALUE of a single KEY:VALUE tag key.
   *
   * Given a key such as `country`, every security's value is attributed to the
   * value(s) of its `country:*` tags (`country:usa` -> the "usa" slice), so a
   * `country` chart reads e.g. "50% usa, 25% poland, 25% germany". A security
   * that carries no value for the key (no `country:*` tag, or only a bare
   * `country:` with an empty value) falls into an "Untagged" slice; cash is a
   * "Cash" slice. Every slice shares one denominator -- the drawn security
   * values plus positive cash -- so percentages reconcile to ~100%.
   *
   * Multi-value handling mirrors {@link buildAllocationByTag}'s overlapping
   * exposure: a security tagged both `country:usa` and `country:poland` (a
   * mixed fund) counts its full value under each, so slices can sum past 100%.
   * Weighted splitting per value is a deliberate follow-up.
   */
  buildAllocationByTagKey(
    securityItems: AllocationItem[],
    tagsBySymbol: Map<
      string,
      Array<{ id: string; name: string; color: string | null }>
    >,
    totalCashValue: number,
    defaultCurrency: string,
    key: string,
  ): AllocationItem[] {
    const palette = [
      "#3b82f6",
      "#22c55e",
      "#f97316",
      "#8b5cf6",
      "#ec4899",
      "#14b8a6",
      "#eab308",
      "#ef4444",
    ];
    const normalizedKey = key.trim().toLowerCase();

    // valueKey (case-folded) -> { display value, colour, the slice values it
    // regroups }, summed exactly (`sumMoney`), as `buildAllocationByTag` does.
    const valueBuckets = new Map<
      string,
      { name: string; color: string | null; values: number[] }
    >();
    const unassignedValues: number[] = [];
    const includedValues: number[] = [];

    for (const item of securityItems) {
      if (item.type !== "security" || item.value <= 0) continue;
      includedValues.push(item.value);
      const tags = item.symbol ? (tagsBySymbol.get(item.symbol) ?? []) : [];

      // Distinct concrete values this security carries under the key.
      const matched = new Map<
        string,
        { display: string; color: string | null }
      >();
      for (const tag of tags) {
        const parsed = parseTag(tag.name);
        if (parsed.key === null || parsed.key.toLowerCase() !== normalizedKey) {
          continue;
        }
        if (parsed.value === null) continue; // bare `key:` -> no concrete value
        const valueKey = parsed.value.toLowerCase();
        if (!matched.has(valueKey)) {
          matched.set(valueKey, { display: parsed.value, color: tag.color });
        }
      }

      if (matched.size === 0) {
        unassignedValues.push(item.value);
        continue;
      }
      for (const [valueKey, meta] of matched) {
        const existing = valueBuckets.get(valueKey);
        if (existing) {
          existing.values.push(item.value);
        } else {
          valueBuckets.set(valueKey, {
            name: meta.display,
            color: meta.color,
            values: [item.value],
          });
        }
      }
    }

    const positiveCash = totalCashValue > 0 ? totalCashValue : 0;
    const drawnTotal = sumMoney([...includedValues, positiveCash], MONEY_SCALE);
    const unassignedValue = sumMoney(unassignedValues, MONEY_SCALE);
    const pct = (value: number) =>
      drawnTotal > 0 ? (value / drawnTotal) * 100 : 0;

    const allocation: AllocationItem[] = [];

    if (totalCashValue > 0) {
      allocation.push({
        name: "Cash",
        symbol: null,
        type: "cash",
        value: totalCashValue,
        percentage: pct(totalCashValue),
        color: "#6b7280",
        currencyCode: defaultCurrency,
      });
    }

    const sortedValues = [...valueBuckets.values()]
      .map(({ values, ...bucket }) => ({
        ...bucket,
        value: sumMoney(values, MONEY_SCALE),
      }))
      .sort((a, b) => b.value - a.value);
    let colorIndex = 0;
    for (const bucket of sortedValues) {
      allocation.push({
        name: bucket.name,
        symbol: null,
        type: "tag",
        value: bucket.value,
        percentage: pct(bucket.value),
        color: bucket.color || palette[colorIndex % palette.length],
        currencyCode: defaultCurrency,
      });
      colorIndex++;
    }

    if (unassignedValue > 0) {
      allocation.push({
        name: "Untagged",
        symbol: null,
        type: "untagged",
        value: unassignedValue,
        percentage: pct(unassignedValue),
        color: "#9ca3af",
        currencyCode: defaultCurrency,
      });
    }

    return allocation;
  }

  // ---------------------------------------------------------------------------
  // Performance metrics
  // ---------------------------------------------------------------------------

  /**
   * Calculate CAGR (Compound Annual Growth Rate).
   * CAGR = (Portfolio Value / Net Invested) ^ (1/years) - 1
   */
  async calculateCAGR(
    userId: string,
    allInvestmentAccountIds: string[],
    totalNetInvested: number,
    totalPortfolioValue: number,
  ): Promise<number | null> {
    if (
      totalNetInvested <= 0 ||
      totalPortfolioValue <= 0 ||
      allInvestmentAccountIds.length === 0
    ) {
      return null;
    }

    const earliestRow: { earliest: string }[] = await withScopedDb(
      this.dataSource,
      async (m) =>
        m.query(
          `SELECT MIN(transaction_date) as earliest
       FROM investment_transactions
       WHERE user_id = $1
         AND account_id = ANY($2)
         AND transaction_date <= $3::date
         AND status != 'VOID'`,
          [userId, allInvestmentAccountIds, await userTodayYMD(m, userId)],
        ),
    );
    if (!earliestRow[0]?.earliest) return null;

    const earliest = new Date(earliestRow[0].earliest);
    const now = new Date();
    const years =
      (now.getTime() - earliest.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
    // CAGR annualizes the total return, so for periods shorter than a year
    // it extrapolates a few days of price movement into a multi-decade
    // growth rate. The math is correct but the number is meaningless and
    // can run into the thousands of percent (or worse) for fresh accounts.
    if (years < 1) return null;

    return (
      (Math.pow(totalPortfolioValue / totalNetInvested, 1 / years) - 1) * 100
    );
  }

  // ---------------------------------------------------------------------------
  // Stored price history, for the per-period valuations the reports walk
  // ---------------------------------------------------------------------------

  /**
   * The stored closes `lookupPrice` can answer from for any date in
   * `[from, to]`, per security, ascending by date.
   *
   * "On or before `d`" for `d` in the window is either a close inside the
   * window or the single newest close before it, so those are all that is
   * read: the in-window rows plus one preceding row per security (served by
   * `idx_security_prices_security_date`). Reading every close ever stored
   * loaded a security's whole history for a one-month report.
   */
  async getAllPricesForSecurities(
    securityIds: string[],
    window: { from: string; to: string },
  ): Promise<Map<string, { date: string; price: number }[]>> {
    if (securityIds.length === 0) return new Map();

    const rows: {
      security_id: string;
      price_date: string;
      close_price: string;
    }[] = await withScopedDb(this.dataSource, (m) =>
      m.query(
        `SELECT security_id, price_date::text AS price_date, close_price
           FROM (
             SELECT sp.security_id, sp.price_date, sp.close_price
               FROM security_prices sp
              WHERE sp.security_id = ANY($1::uuid[])
                AND sp.price_date >= $2::date
                AND sp.price_date <= $3::date
             UNION ALL
             SELECT pre.security_id, pre.price_date, pre.close_price
               FROM unnest($1::uuid[]) AS s(id)
               CROSS JOIN LATERAL (
                 SELECT sp.security_id, sp.price_date, sp.close_price
                   FROM security_prices sp
                  WHERE sp.security_id = s.id
                    AND sp.price_date < $2::date
                  ORDER BY sp.price_date DESC
                  LIMIT 1
               ) pre
           ) prices
          ORDER BY security_id, price_date ASC`,
        [securityIds, window.from, window.to],
      ),
    );

    const result = new Map<string, { date: string; price: number }[]>();
    for (const row of rows) {
      let arr = result.get(row.security_id);
      if (!arr) {
        arr = [];
        result.set(row.security_id, arr);
      }
      arr.push({ date: row.price_date, price: Number(row.close_price) });
    }
    return result;
  }

  /**
   * Look up the price for a security on or before a given date using binary
   * search. A traded option past its expiry on `date` has none
   * (`isOptionPastExpiry`, stock-options section 11).
   */
  lookupPrice(
    securityId: string,
    date: string,
    allPrices: Map<string, { date: string; price: number }[]>,
    security?: ExpiringSecurity | null,
  ): number | null {
    if (isOptionPastExpiry(security, date)) return null;
    const prices = allPrices.get(securityId);
    if (!prices || prices.length === 0) return null;

    let lo = 0;
    let hi = prices.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (prices[mid].date <= date) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best >= 0 ? prices[best].price : null;
  }
}

/** Preserve the unrounded units of each period figure the report sums. */
function capitalGainReadings(
  start: FxConversion | null,
  end: FxConversion | null,
  gain: FxAggregate | null,
) {
  const opening = start === null ? null : FxAggregate.of(start);
  const closing = end === null ? null : FxAggregate.of(end);
  const total = gain?.sign === 0 ? FxAggregate.of(0) : gain;
  return {
    startValue: opening?.unroundedSubtotal ?? null,
    endValue: closing?.unroundedSubtotal ?? null,
    totalCapitalGain: total?.unroundedSubtotal ?? null,
    exactSums: {
      startValue: opening?.serializedSubtotal ?? null,
      endValue: closing?.serializedSubtotal ?? null,
      totalCapitalGain: total?.serializedSubtotal ?? null,
    },
  };
}

/** A converted row figure as the nearest double to its exact value. */
function exactReading(conversion: FxConversion | null): number | null {
  return conversion === null
    ? null
    : FxAggregate.of(conversion).unroundedSubtotal;
}

/** Cache key for the stored observation used as an inverse divisor. */
function inverseRateCacheKey(pair: string): string {
  return `inverse:${pair}`;
}
