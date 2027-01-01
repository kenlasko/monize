import { Injectable, Logger } from "@nestjs/common";
import { DataSource, In } from "typeorm";
import { withScopedDb } from "../common/db/scoped-db";
import {
  notAfterTodaySql,
  readerToday,
  USER_DATED_PRICE_SOURCES,
} from "./latest-price.util";
import { isOptionPastExpiry } from "./option-expiry.util";
import { resolveUserDefaultCurrency } from "../common/default-currency.util";
import { Security } from "./entities/security.entity";
import { Holding } from "./entities/holding.entity";
import { Account, AccountType } from "../accounts/entities/account.entity";
import { YahooFinanceService } from "./yahoo-finance.service";
import {
  PortfolioCalculationService,
  FxRateCache,
} from "./portfolio-calculation.service";
import { roundToDecimals } from "../common/round.util";
import { FxConversion } from "../common/fx-conversion";
import { FxAggregate, shareOf } from "../common/fx-aggregate";
import { reportPlacesOf } from "../common/report-figure";
import {
  ASSET_CLASS_LABELS,
  AssetClassKey,
  countryForExchange,
  acceptsManualAssetWeightings,
  assetClassForSecurityType,
  canonicalAssetClassKey,
  isOtherAllocationName,
} from "./security-enums";
import {
  loadValuedInvestmentAccounts,
  missingLinkedHalves,
} from "./investment-scope.util";
import { isUnvaluedSecurity } from "./unvalued-security.util";

export interface SectorWeightingItem {
  sector: string;
  directValue: number;
  etfValue: number;
  totalValue: number;
  percentage: number;
}

/**
 * What the weightings' total could and could not be worked out from. Same
 * field names as `PortfolioSummary`, so a consumer reads one vocabulary.
 */
export interface WeightingCompleteness {
  /**
   * The value of what was priced and converted (holdings, plus account cash in
   * the look-through rollups): the base every percentage is a share of. Safe
   * beside the gaps, never under a "total" caption.
   */
  knownSubtotal: number;
  /** True when every held position was priced AND converted. */
  valuationComplete: boolean;
  pricesComplete: boolean;
  fxComplete: boolean;
  unpricedSecurityIds: string[];
  unpricedSymbols: string[];
  /** "SEC->REPORTING" pairs with no rate. */
  missingRatePairs: string[];
}

const COMPLETE_EMPTY: WeightingCompleteness = {
  knownSubtotal: 0,
  valuationComplete: true,
  pricesComplete: true,
  fxComplete: true,
  unpricedSecurityIds: [],
  unpricedSymbols: [],
  missingRatePairs: [],
};

function completenessOf(
  agg: FxAggregate,
  unpriced: Map<string, string>,
  places: number,
): WeightingCompleteness {
  const missingRatePairs = agg.missingPairs;
  const pricesComplete = unpriced.size === 0;
  const fxComplete = missingRatePairs.length === 0;
  return {
    knownSubtotal: agg.knownSubtotalAt(places),
    valuationComplete: pricesComplete && fxComplete,
    pricesComplete,
    fxComplete,
    unpricedSecurityIds: [...unpriced.keys()].sort(),
    unpricedSymbols: [...unpriced.values()].sort(),
    missingRatePairs,
  };
}

export interface SectorWeightingResult extends WeightingCompleteness {
  items: SectorWeightingItem[];
  /** null while any holding is unpriced or unconvertible; see `knownSubtotal`. */
  totalPortfolioValue: number | null;
  totalDirectValue: number;
  totalEtfValue: number;
  unclassifiedValue: number;
  /** `unclassifiedValue`'s share, divided from the unrounded sums. */
  unclassifiedPercentage: number;
}

export interface CountryWeightingItem {
  /** Identifies the bucket, whatever its name's spelling. */
  id: string;
  country: string;
  /** `cash` for uninvested account cash; null for a country or a typed name. */
  countryKey: "cash" | null;
  directValue: number;
  etfValue: number;
  totalValue: number;
  percentage: number;
}

export interface CountryWeightingResult extends WeightingCompleteness {
  items: CountryWeightingItem[];
  totalPortfolioValue: number | null;
  totalDirectValue: number;
  totalEtfValue: number;
  /**
   * Value with no country classification: ETF/fund value beyond the manual
   * weightings (the "Other" remainder) plus stocks on exchanges we can't map.
   * The frontend renders this as an "Other" slice.
   */
  unclassifiedValue: number;
  /** `unclassifiedValue`'s share, divided from the unrounded sums. */
  unclassifiedPercentage: number;
}

export interface AssetClassWeightingItem {
  /** Identifies the bucket, whatever its name's spelling. */
  id: string;
  /**
   * The class's display name: the English name of a canonical class, or the
   * user's own spelling of a class that maps to none.
   */
  assetClass: string;
  /**
   * The canonical class this bucket is, for the UI to translate; null for a
   * name the user typed that maps to no canonical class.
   */
  assetClassKey: AssetClassKey | null;
  directValue: number;
  etfValue: number;
  totalValue: number;
  percentage: number;
}

export interface AssetClassWeightingResult extends WeightingCompleteness {
  items: AssetClassWeightingItem[];
  totalPortfolioValue: number | null;
  totalDirectValue: number;
  totalEtfValue: number;
  /**
   * Value with no asset-class classification: fund value beyond the manual
   * weightings (the "Other" remainder) plus securities whose type says nothing
   * definite (a fund with no breakdown, options, GICs).
   */
  unclassifiedValue: number;
  /** `unclassifiedValue`'s share, divided from the unrounded sums. */
  unclassifiedPercentage: number;
}

/** Why part of a security belongs to no class or country. */
export type UnclassifiedReason =
  | "noBreakdown"
  | "partialBreakdown"
  | "typeHasNoClass"
  | "noCountryForExchange"
  | "typeHasNoCountry";

/** What one holding or cash account put into one bucket, before rounding. */
export interface LookThroughContribution {
  /** The bucket's id, or null for the unclassified remainder. */
  bucketId: string | null;
  source:
    | { kind: "security"; holding: Holding }
    | { kind: "cashAccount"; account: Account };
  value: FxAggregate;
  /** The whole holding or balance `value` is a part of. */
  fullValue: FxAggregate;
  /** The fraction of `fullValue` that counts here. */
  weight: number;
  reason?: UnclassifiedReason;
}

/** The unrounded parts behind a rollup, for a figure built from it. */
interface LookThroughDetail {
  /** The exact unclassified value and portfolio total behind the figures. */
  unclassified: FxAggregate;
  total: FxAggregate;
  places: number;
  currencyCode: string;
  contributions: LookThroughContribution[];
  /** The accounts the figures cover, by id. */
  accounts: ReadonlyMap<string, Account>;
  /** Net account cash when it is a debt no bucket shows, else null. */
  undrawnCashDebt: FxAggregate | null;
  /** Short positions left out of a rollup that omits them. */
  undrawnSymbols: string[];
}

/** One bucket of a look-through rollup, before it is named country/assetClass. */
interface LookThroughItem<K extends string> {
  id: string;
  name: string;
  /** The canonical bucket this is, when the dimension has a vocabulary. */
  key: K | null;
  directValue: number;
  etfValue: number;
  totalValue: number;
  percentage: number;
  /** The bucket's exact value, for a figure folded over buckets. */
  exact: FxAggregate;
}

interface LookThroughResult<K extends string> extends WeightingCompleteness {
  items: LookThroughItem<K>[];
  totalPortfolioValue: number | null;
  totalDirectValue: number;
  totalEtfValue: number;
  unclassifiedValue: number;
  unclassifiedPercentage: number;
  detail: LookThroughDetail;
}

/** The three ways the allocation report cuts a portfolio. */
export const ALLOCATION_VIEWS = ["security", "assetClass", "country"] as const;
export type AllocationView = (typeof ALLOCATION_VIEWS)[number];

/** How a rollup reads a security: split, placed whole, or not placed and why. */
type Classification =
  | {
      slices: { name: string; weight: number }[];
    }
  | { direct: string }
  | { reason: UnclassifiedReason };

/** One slice of a look-through breakdown as returned to the LLM tools. */
export interface LlmAllocationSlice {
  name: string;
  value: number;
  percentage: number;
}

export interface LlmAllocationBreakdown {
  items: LlmAllocationSlice[];
  /** Value not attributed to any named bucket, shown in the UI as "Other". */
  unclassifiedValue: number;
  unclassifiedPercentage: number;
}

/** Both portfolio look-through breakdowns in one LLM-friendly payload. */
export interface LlmLookThrough extends WeightingCompleteness {
  /** null while `valuationComplete` is false; percentages are over `knownSubtotal`. */
  totalPortfolioValue: number | null;
  byCountry: LlmAllocationBreakdown;
  byAssetClass: LlmAllocationBreakdown;
}

/**
 * Cap on the buckets listed per breakdown for the LLM. Beyond this the tail is
 * folded into the unclassified "Other" value so a long-tail portfolio cannot
 * blow out the tool result.
 */
const MAX_LLM_LOOK_THROUGH_ITEMS = 25;

/**
 * Trim a rollup to its largest buckets and fold the tail into the unclassified
 * value, so the parts always add up to the portfolio total.
 */
function toLlmBreakdown(
  result: LookThroughResult<string>,
): LlmAllocationBreakdown {
  const kept = result.items.slice(0, MAX_LLM_LOOK_THROUGH_ITEMS);
  const tail = result.items.slice(MAX_LLM_LOOK_THROUGH_ITEMS);
  // The tail folds as aggregates and the "Other" is read once (INV-REPORT-005).
  const other = FxAggregate.sum([
    result.detail.unclassified,
    ...tail.map((i) => i.exact),
  ]);
  return {
    items: kept.map((i) => ({
      name: i.name,
      value: i.totalValue,
      percentage: i.percentage,
    })),
    unclassifiedValue: other.knownSubtotalAt(result.detail.places),
    unclassifiedPercentage: percentOf(other, result.detail.total),
  };
}

/**
 * A weighting's share in percent at two decimals, divided from the unrounded
 * aggregates (rule 8): never a reading over a reading.
 */
function percentOf(part: FxAggregate, whole: FxAggregate): number {
  return roundToDecimals(shareOf(part, whole), 2);
}

/** Adds `value` to `key`'s aggregate in `map`. */
function foldInto(
  map: Map<string, FxAggregate>,
  key: string,
  value: number | FxConversion,
): void {
  const agg = map.get(key) ?? new FxAggregate();
  agg.addConverted(value);
  map.set(key, agg);
}

/** The live rates to value a set of accounts with, fetched or already shared. */
type LiveRates = (
  accounts: Account[],
  holdingsAccountIds: string[],
  defaultCurrency: string,
) => Promise<FxRateCache>;

/** The bucket uninvested account cash joins, in either look-through view. */
const ACCOUNT_CASH_BUCKET = ASSET_CLASS_LABELS.cash;

@Injectable()
export class SectorWeightingService {
  private readonly logger = new Logger(SectorWeightingService.name);

  constructor(
    private dataSource: DataSource,
    private yahooFinanceService: YahooFinanceService,
    private portfolioCalculationService: PortfolioCalculationService,
  ) {}

  /**
   * Fetch and cache sector data from Yahoo Finance for securities that
   * are missing it or have stale data (> 7 days old).
   */
  async ensureSectorData(securities: Security[]): Promise<void> {
    const STALE_MS = 7 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    const toUpdate: Security[] = [];

    for (const sec of securities) {
      if (sec.skipPriceUpdates) continue;

      const isFresh =
        sec.sectorDataUpdatedAt &&
        now - new Date(sec.sectorDataUpdatedAt).getTime() < STALE_MS;
      if (isFresh) continue;

      const isStock =
        sec.securityType === "STOCK" || sec.securityType === "Equity";
      const isEtf = sec.securityType === "ETF";

      if (isStock && !sec.sector) {
        const yahooSymbol = this.yahooFinanceService.getYahooSymbol(
          sec.symbol,
          sec.exchange,
        );
        const info =
          await this.yahooFinanceService.fetchStockSectorInfo(yahooSymbol);
        if (info) {
          sec.sector = info.sector;
          sec.industry = info.industry;
        }
        sec.sectorDataUpdatedAt = new Date();
        toUpdate.push(sec);
      } else if (isEtf && !sec.sectorWeightings) {
        const yahooSymbol = this.yahooFinanceService.getYahooSymbol(
          sec.symbol,
          sec.exchange,
        );
        // Only a request that reached the provider makes the row fresh.
        if (await this.fillEtfBreakdowns(sec, yahooSymbol)) {
          sec.sectorDataUpdatedAt = new Date();
          toUpdate.push(sec);
        }
      } else if (sec.sectorDataUpdatedAt && !isFresh && (isStock || isEtf)) {
        // Re-fetch stale data
        const yahooSymbol = this.yahooFinanceService.getYahooSymbol(
          sec.symbol,
          sec.exchange,
        );
        if (isStock) {
          const info =
            await this.yahooFinanceService.fetchStockSectorInfo(yahooSymbol);
          if (info) {
            sec.sector = info.sector;
            sec.industry = info.industry;
          }
        } else if (!(await this.fillEtfBreakdowns(sec, yahooSymbol))) {
          // The refresh never happened, so the row is exactly as stale as it
          // was and stays eligible for the next sweep.
          continue;
        }
        sec.sectorDataUpdatedAt = new Date();
        toUpdate.push(sec);
      }
    }

    if (toUpdate.length > 0) {
      await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Security).save(toUpdate),
      );
    }
  }

  /**
   * Fill a fund's sector weightings and asset-class split from the provider.
   *
   * Both come out of the same `topHoldings` response, so they are fetched
   * together -- asking twice was two identical requests per fund.
   *
   * The asset-class column is documented as manual and the allocation editor
   * writes it, so a fetched value must never overwrite a typed one: the
   * provider's split is a convenience for funds nobody has described, not a
   * source of truth that outranks the owner. It matters to the GEM report,
   * whose defensive roles are compared on exactly this breakdown.
   *
   * Returns whether the request actually reached the provider, which is what
   * decides freshness. The two are not the same question: the provider
   * distinguishes `null` (the request failed) from `[]` (it answered, and the
   * fund has no breakdown to give), and only the second is knowledge. Stamping
   * `sectorDataUpdatedAt` on a failure suppressed the retry for a week behind a
   * row that looked up to date, which is how a transient outage turned into a
   * fund with no asset-class data and no way back.
   */
  private async fillEtfBreakdowns(
    sec: Security,
    yahooSymbol: string,
  ): Promise<boolean> {
    const { sectors, assets } =
      await this.yahooFinanceService.fetchEtfBreakdowns(yahooSymbol);
    if (sectors === null && assets === null) return false;
    if (sectors) sec.sectorWeightings = sectors;
    if (!sec.assetWeightings?.length && assets?.length) {
      sec.assetWeightings = assets;
    }
    // One half missing is still an answer: the fund was described, just not in
    // both dimensions, and re-asking every sweep would not change that.
    return true;
  }
  /**
   * Get the latest price per security from security_prices table.
   */
  private async getLatestPrices(
    securityIds: string[],
  ): Promise<Map<string, number>> {
    const priceMap = new Map<string, number>();
    if (securityIds.length === 0) return priceMap;

    // The bound is `notAfterTodaySql`, the same as PortfolioService's latest
    // read (this service cannot inject that one: module cycle).
    // An option past its expiry has no current price, as PortfolioService's
    // read drops it (`isOptionPastExpiry`).
    const { rows, day } = await withScopedDb(this.dataSource, async (m) => {
      const readerDay = await readerToday(m);
      const found: {
        security_id: string;
        close_price: string;
        security_type?: string | null;
        expiration_date?: string | null;
      }[] = await m.query(
        `SELECT DISTINCT ON (sp.security_id) sp.security_id, sp.close_price,
                s.security_type, TO_CHAR(s.expiration_date, 'YYYY-MM-DD') AS expiration_date
         FROM security_prices sp
         JOIN securities s ON s.id = sp.security_id
         WHERE sp.security_id = ANY($1) AND ${notAfterTodaySql("$2", "$3", "sp")}
         ORDER BY sp.security_id, sp.price_date DESC`,
        [securityIds, readerDay, USER_DATED_PRICE_SOURCES],
      );
      return { rows: found, day: readerDay };
    });
    for (const row of rows) {
      const security = {
        securityType: row.security_type,
        expirationDate: row.expiration_date,
      };
      if (isOptionPastExpiry(security, day)) continue;
      priceMap.set(row.security_id, Number(row.close_price));
    }
    return priceMap;
  }

  /**
   * Convenience method: load securities by IDs and ensure sector data is cached.
   * Used by the price refresh flow to populate sector data alongside prices.
   */
  async ensureSectorDataByIds(securityIds: string[]): Promise<void> {
    if (securityIds.length === 0) return;
    const securities = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Security).find({
        where: { id: In(securityIds) },
      }),
    );
    await this.ensureSectorData(securities);
  }

  /**
   * Compute sector weightings for a user's investment portfolio.
   */
  async getSectorWeightings(
    userId: string,
    accountIds?: string[],
    securityIds?: string[],
  ): Promise<SectorWeightingResult> {
    // 1. Resolve investment accounts
    let investmentAccounts: Account[];
    if (accountIds && accountIds.length > 0) {
      investmentAccounts = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Account).find({
          where: {
            userId,
            id: In(accountIds),
            accountType: AccountType.INVESTMENT,
          },
        }),
      );
    } else {
      investmentAccounts = await withScopedDb(this.dataSource, (m) =>
        loadValuedInvestmentAccounts(m, userId),
      );
    }

    const categorised =
      this.portfolioCalculationService.categoriseAccounts(investmentAccounts);

    // 2. Get holdings for those accounts
    let holdings: Holding[];
    if (categorised.holdingsAccountIds.length > 0) {
      holdings = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Holding).find({
          where: { accountId: In(categorised.holdingsAccountIds) },
          relations: ["security"],
        }),
      );
    } else {
      holdings = [];
    }

    // Filter by securityIds if provided
    if (securityIds && securityIds.length > 0) {
      holdings = holdings.filter((h) => securityIds.includes(h.securityId));
    }

    // Filter out zero-quantity holdings, and employee options, which are in
    // no total (SO-4, INV-OPTION-005).
    holdings = holdings.filter(
      (h) =>
        Math.abs(Number(h.quantity)) >= 0.0001 &&
        !isUnvaluedSecurity(h.security),
    );

    if (holdings.length === 0) {
      return {
        items: [],
        totalPortfolioValue: 0,
        totalDirectValue: 0,
        totalEtfValue: 0,
        unclassifiedValue: 0,
        unclassifiedPercentage: 0,
        ...COMPLETE_EMPTY,
      };
    }

    // 3. Get latest prices
    const uniqueSecurityIds = [...new Set(holdings.map((h) => h.securityId))];
    const priceMap = await this.getLatestPrices(uniqueSecurityIds);
    // A bond-linked holding is its own account's lots, not quantity x the
    // program-wide blend (bond-program-securities.md 2.4).
    const bondValues = await this.portfolioCalculationService.valueBondHoldings(
      userId,
      holdings,
      priceMap,
    );

    // 4. Ensure sector data is cached
    const securities = holdings.map((h) => h.security);
    const uniqueSecurities = Array.from(
      new Map(securities.map((s) => [s.id, s])).values(),
    );
    await this.ensureSectorData(uniqueSecurities);

    // 5. Build sector maps
    const rateCache: FxRateCache = new Map();
    const agg = new FxAggregate();
    const unpriced = new Map<string, string>();
    // Totals are shown in the reader's reporting currency, not whichever
    // account sorts first.
    const defaultCurrency = await resolveUserDefaultCurrency(
      this.dataSource,
      userId,
    );

    // Each figure folds exactly and is read once at the reporting currency's
    // places; each share is divided from the unrounded sums (INV-REPORT-005).
    const places = await reportPlacesOf(this.dataSource, defaultCurrency);
    const directMap = new Map<string, FxAggregate>(); // sector -> value
    const etfMap = new Map<string, FxAggregate>(); // sector -> value
    const unclassified = new FxAggregate();

    for (const holding of holdings) {
      const quantity = Number(holding.quantity);
      const price = priceMap.get(holding.securityId);
      const own = holding.security.bondProgramId
        ? bondValues.get(`${holding.accountId}:${holding.securityId}`)
        : undefined;
      // Unpriced is unknown, not zero: it is left out of the weights and the
      // total is withheld; a linked one never falls back to the blend.
      if (holding.security.bondProgramId ? !own : price == null) {
        agg.addUnknown();
        unpriced.set(holding.securityId, holding.security.symbol);
        continue;
      }
      const nativeValue = own ? own.marketValue : quantity * (price as number);

      // `null` means no rate exists for the pair. A sector weighting is a share
      // of a total, so counting an unconverted foreign value would misstate
      // this sector's share and every other sector's with it (audit P5-009).
      // Skipping is the honest option; the conversion logs the missing pair.
      const converted =
        await this.portfolioCalculationService.conversionToDefault(
          nativeValue,
          holding.security.currencyCode,
          defaultCurrency,
          rateCache,
        );
      agg.add(converted, holding.security.currencyCode, defaultCurrency);
      if (converted === null) continue;
      const marketValue = converted;

      const sec = holding.security;
      const isStock =
        sec.securityType === "STOCK" || sec.securityType === "Equity";
      const isEtf = sec.securityType === "ETF";

      if (isStock && sec.sector) {
        foldInto(directMap, sec.sector, marketValue);
      } else if (isEtf && sec.sectorWeightings?.length) {
        for (const sw of sec.sectorWeightings) {
          foldInto(etfMap, sw.sector, marketValue.value * sw.weight);
        }
      } else {
        unclassified.addConverted(marketValue);
      }
    }

    // 6. Merge maps and compute percentages
    const allSectors = new Set([...directMap.keys(), ...etfMap.keys()]);
    const totalDirect = FxAggregate.sum(directMap.values());
    const totalEtf = FxAggregate.sum(etfMap.values());
    const total = FxAggregate.sum([totalDirect, totalEtf, unclassified]);

    const items: SectorWeightingItem[] = [];
    for (const sector of allSectors) {
      const dv = directMap.get(sector) ?? new FxAggregate();
      const ev = etfMap.get(sector) ?? new FxAggregate();
      const bucket = FxAggregate.sum([dv, ev]);
      items.push({
        sector,
        directValue: dv.knownSubtotalAt(places),
        etfValue: ev.knownSubtotalAt(places),
        totalValue: bucket.knownSubtotalAt(places),
        percentage: percentOf(bucket, total),
      });
    }

    // Sort by totalValue descending
    items.sort((a, b) => b.totalValue - a.totalValue);

    return {
      items,
      // Withheld while a holding was left out; weights are over the known part.
      totalPortfolioValue: agg.isComplete
        ? total.knownSubtotalAt(places)
        : null,
      totalDirectValue: totalDirect.knownSubtotalAt(places),
      totalEtfValue: totalEtf.knownSubtotalAt(places),
      unclassifiedValue: unclassified.knownSubtotalAt(places),
      unclassifiedPercentage: percentOf(unclassified, total),
      ...completenessOf(agg, unpriced, places),
    };
  }

  /**
   * Compute a country (geographic look-through) breakdown for the portfolio.
   *
   * Unlike sector data, country exposure is entered manually on each ETF/fund
   * (`security.countryWeightings`, decimal 0-1) because the providers don't
   * supply it. Individual stocks are placed by their listing exchange via
   * `countryForExchange`. ETF/fund value beyond the manual weightings, and
   * stocks we can't map, fall into `unclassifiedValue` ("Other").
   *
   * A name is the reader's own, so a region ("Global") or a group ("Fixed") is
   * a bucket like any country. Uninvested account cash is the `cash` bucket, so
   * this view and the asset classes total the same money; a `securityIds`
   * filter leaves it out.
   */
  async getCountryWeightings(
    userId: string,
    accountIds?: string[],
    securityIds?: string[],
  ): Promise<CountryWeightingResult> {
    const { detail, ...result } = await this.countryLookThrough(
      userId,
      accountIds,
      securityIds,
    );
    return {
      ...result,
      items: result.items.map(({ name, key, exact, ...rest }) => ({
        country: name,
        countryKey: key,
        ...rest,
      })),
    };
  }

  /** The country rollup with the exact figures the LLM breakdown folds. */
  private countryLookThrough(
    userId: string,
    accountIds?: string[],
    securityIds?: string[],
    liveRates?: LiveRates,
  ): Promise<LookThroughResult<"cash">> {
    const classify = (sec: Security): Classification => {
      const isStock =
        sec.securityType === "STOCK" || sec.securityType === "Equity";
      const isFund =
        sec.securityType === "ETF" || sec.securityType === "MUTUAL_FUND";
      if (isFund && sec.countryWeightings?.length) {
        return { slices: sec.countryWeightings };
      }
      const listingCountry = isStock ? countryForExchange(sec.exchange) : null;
      if (listingCountry) {
        return { direct: listingCountry };
      }
      if (isFund) return { reason: "noBreakdown" };
      return { reason: isStock ? "noCountryForExchange" : "typeHasNoCountry" };
    };
    return this.computeLookThrough(
      userId,
      accountIds,
      securityIds,
      classify,
      // Cash is the one name with a meaning of its own here; every other is the
      // reader's.
      (name) =>
        name.trim().toLowerCase() === ACCOUNT_CASH_BUCKET.toLowerCase()
          ? { key: "cash", label: ACCOUNT_CASH_BUCKET }
          : null,
      liveRates,
    );
  }

  /**
   * Compute an asset-class look-through breakdown for the portfolio.
   *
   * The asset-class counterpart of `getCountryWeightings`: funds, GICs and
   * "Other" securities are split by their manual `assetWeightings` (decimal
   * 0-1), and anything without a
   * breakdown is placed by security type via `assetClassForSecurityType` (a
   * stock is equity, a bond is fixed income). Fund value beyond the manual
   * weightings, and securities whose type says nothing definite (a fund with no
   * breakdown, options, an undescribed GIC), fall into `unclassifiedValue` ("Other").
   *
   * Every name is read through `canonicalAssetClassKey` before buckets merge,
   * so a stock's type default and a fund's "Stocks" slice are one `equity`
   * bucket. A name that maps to no canonical class is the user's own and is
   * merged case-insensitively under the first spelling seen.
   *
   * Uninvested account cash joins the `cash` bucket, so the classes add up to
   * what the portfolio is worth. A `securityIds` filter asks about those
   * securities only and leaves it out.
   */
  async getAssetClassWeightings(
    userId: string,
    accountIds?: string[],
    securityIds?: string[],
  ): Promise<AssetClassWeightingResult> {
    const { detail, ...result } = await this.assetClassLookThrough(
      userId,
      accountIds,
      securityIds,
    );
    return {
      ...result,
      items: result.items.map(({ name, key, exact, ...rest }) => ({
        assetClass: name,
        assetClassKey: key,
        ...rest,
      })),
    };
  }

  /** The asset-class rollup with the exact figures the LLM breakdown folds. */
  private assetClassLookThrough(
    userId: string,
    accountIds?: string[],
    securityIds?: string[],
    liveRates?: LiveRates,
  ): Promise<LookThroughResult<AssetClassKey>> {
    return this.computeLookThrough(
      userId,
      accountIds,
      securityIds,
      (sec) => {
        const splittable = acceptsManualAssetWeightings(sec.securityType);
        if (splittable && sec.assetWeightings?.length) {
          return { slices: sec.assetWeightings };
        }
        const direct = assetClassForSecurityType(sec.securityType);
        if (direct) return { direct };
        return { reason: splittable ? "noBreakdown" : "typeHasNoClass" };
      },
      (name) => {
        const key = canonicalAssetClassKey(name);
        return key ? { key, label: ASSET_CLASS_LABELS[key] } : null;
      },
      liveRates,
    );
  }

  /**
   * Shared look-through rollup behind the country and asset-class breakdowns.
   *
   * `classify` decides, per security, either a manual `slices` breakdown
   * (weights are decimals 0-1; the shortfall under 1.0 is unclassified) or a
   * single `direct` bucket inferred from the security itself. Returning neither
   * -- or a null `direct` -- sends the whole position to `unclassifiedValue`.
   *
   * `canonical` names the canonical bucket a name stands for; every name it
   * recognises merges into that one bucket under its label, whatever the
   * spelling. Any other name is keyed case-insensitively and reported under the
   * first spelling seen, so free-text names that differ only in case are one
   * row.
   */
  private async computeLookThrough<K extends string>(
    userId: string,
    accountIds: string[] | undefined,
    securityIds: string[] | undefined,
    classify: (security: Security) => Classification,
    canonical: (name: string) => { key: K; label: string } | null,
    liveRates: LiveRates = (...scope) => this.fetchLiveRates(...scope),
    omitShorts = false,
  ): Promise<LookThroughResult<K>> {
    let investmentAccounts: Account[];
    if (accountIds && accountIds.length > 0) {
      investmentAccounts = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Account).find({
          where: {
            userId,
            id: In(accountIds),
            accountType: AccountType.INVESTMENT,
          },
        }),
      );
    } else {
      investmentAccounts = await withScopedDb(this.dataSource, (m) =>
        loadValuedInvestmentAccounts(m, userId),
      );
    }

    const countsCash = !securityIds?.length;
    const named = !!accountIds?.length;
    // A named account brings its linked half, as the portfolio summary does, so
    // naming the cash side covers the pair's holdings as well as its cash.
    if (countsCash && named) {
      investmentAccounts = await this.withLinkedAccounts(
        userId,
        investmentAccounts,
      );
    }

    const categorised =
      this.portfolioCalculationService.categoriseAccounts(investmentAccounts);

    let holdings: Holding[];
    if (categorised.holdingsAccountIds.length > 0) {
      holdings = await withScopedDb(this.dataSource, (m) =>
        m.getRepository(Holding).find({
          where: { accountId: In(categorised.holdingsAccountIds) },
          relations: ["security"],
        }),
      );
    } else {
      holdings = [];
    }

    if (securityIds && securityIds.length > 0) {
      holdings = holdings.filter((h) => securityIds.includes(h.securityId));
    }
    // Employee options are in no total (SO-4, INV-OPTION-005).
    holdings = holdings.filter(
      (h) =>
        Math.abs(Number(h.quantity)) >= 0.0001 &&
        !isUnvaluedSecurity(h.security),
    );

    // Unnamed, the scope is the portfolio summary's
    // (`loadValuedInvestmentAccounts`), so its cash is the summary's too.
    const cashAccounts = countsCash
      ? [...categorised.cashAccounts, ...categorised.standaloneAccounts]
      : [];

    // Totals are shown in the reader's reporting currency, not whichever
    // account sorts first.
    const defaultCurrency = await resolveUserDefaultCurrency(
      this.dataSource,
      userId,
    );
    const accounts = new Map(investmentAccounts.map((a) => [a.id, a]));

    if (holdings.length === 0 && cashAccounts.length === 0) {
      return {
        items: [],
        totalPortfolioValue: 0,
        totalDirectValue: 0,
        totalEtfValue: 0,
        unclassifiedValue: 0,
        unclassifiedPercentage: 0,
        detail: {
          unclassified: new FxAggregate(),
          total: new FxAggregate(),
          places: 2,
          currencyCode: defaultCurrency,
          contributions: [],
          accounts,
          undrawnCashDebt: null,
          undrawnSymbols: [],
        },
        ...COMPLETE_EMPTY,
      };
    }

    const uniqueSecurityIds = [...new Set(holdings.map((h) => h.securityId))];
    const priceMap = await this.getLatestPrices(uniqueSecurityIds);
    // A bond-linked holding is its own account's lots, not quantity x the
    // program-wide blend (bond-program-securities.md 2.4).
    const bondValues = await this.portfolioCalculationService.valueBondHoldings(
      userId,
      holdings,
      priceMap,
    );

    const agg = new FxAggregate();
    const unpriced = new Map<string, string>();

    // The live rates the portfolio summary values with, so a foreign holding is
    // worth the same in every allocation view; the stored rate is the fallback.
    const rateCache = await liveRates(
      investmentAccounts,
      categorised.holdingsAccountIds,
      defaultCurrency,
    );

    const places = await reportPlacesOf(this.dataSource, defaultCurrency);
    type Bucket = { name: string; key: K | null; value: FxAggregate };
    // "canonical:<key>" for a recognised name, "text:<lower-cased name>" for
    // any other, so a typed name can never collide with a canonical bucket.
    const directMap = new Map<string, Bucket>();
    const etfMap = new Map<string, Bucket>();
    const unclassified = new FxAggregate();
    const contributions: LookThroughContribution[] = [];
    const undrawnShorts = new Set<string>();

    /** Folds `value` into the bucket `name` stands for and returns its id. */
    const add = (
      map: Map<string, Bucket>,
      name: string,
      value: number | FxConversion | FxAggregate,
    ): string => {
      const match = canonical(name);
      const mapKey = match
        ? `canonical:${match.key}`
        : `text:${name.trim().toLowerCase()}`;
      const existing = map.get(mapKey);
      const folded = existing?.value ?? new FxAggregate();
      if (value instanceof FxAggregate) folded.merge(value);
      else folded.addConverted(value);
      map.set(mapKey, {
        name: match?.label ?? existing?.name ?? name.trim(),
        key: match?.key ?? null,
        value: folded,
      });
      return mapKey;
    };

    for (const holding of holdings) {
      const quantity = Number(holding.quantity);
      const price = priceMap.get(holding.securityId);
      const own = holding.security.bondProgramId
        ? bondValues.get(`${holding.accountId}:${holding.securityId}`)
        : undefined;
      // Unpriced is unknown, not zero: it is left out of the weights and the
      // total is withheld; a linked one never falls back to the blend.
      if (holding.security.bondProgramId ? !own : price == null) {
        agg.addUnknown();
        unpriced.set(holding.securityId, holding.security.symbol);
        continue;
      }
      const nativeValue = own ? own.marketValue : quantity * (price as number);

      // See the note above: an unconvertible holding is skipped, not counted
      // at its face value in the wrong currency.
      const converted =
        await this.portfolioCalculationService.conversionToDefault(
          nativeValue,
          holding.security.currencyCode,
          defaultCurrency,
          rateCache,
        );
      if (omitShorts && converted !== null && converted.value <= 0) {
        if (converted.value < 0) undrawnShorts.add(holding.security.symbol);
        continue;
      }
      agg.add(converted, holding.security.currencyCode, defaultCurrency);
      if (converted === null) continue;
      const marketValue = converted;

      const classification = classify(holding.security);
      const fullValue = FxAggregate.of(marketValue);
      // Two names of one split can mean one bucket: one part, both weights.
      const parts = new Map<string, LookThroughContribution>();
      const contribute = (
        bucketId: string | null,
        value: number | FxConversion,
        weight: number,
        reason?: UnclassifiedReason,
      ) => {
        const known = parts.get(bucketId ?? "");
        if (known) {
          known.value.addConverted(value);
          known.weight += weight;
          return;
        }
        parts.set(bucketId ?? "", {
          bucketId,
          source: { kind: "security", holding },
          value: FxAggregate.of(value),
          fullValue,
          weight,
          reason,
        });
      };

      if ("slices" in classification) {
        let allocatedWeight = 0;
        for (const slice of classification.slices) {
          const weight = Number(slice.weight);
          if (!Number.isFinite(weight) || weight <= 0) continue;
          // An "Other" slice isn't a real bucket: leave its weight in the
          // remainder so it merges with the computed "Other" (unclassified).
          if (isOtherAllocationName(slice.name)) continue;
          const part = marketValue.value * weight;
          contribute(add(etfMap, slice.name, part), part, weight);
          allocatedWeight += weight;
        }
        // Anything not allocated by the manual weightings is "Other".
        const remainder = Math.max(0, 1 - allocatedWeight);
        const rest = marketValue.value * remainder;
        unclassified.addConverted(rest);
        contribute(null, rest, remainder, "partialBreakdown");
      } else if ("direct" in classification) {
        contribute(
          add(directMap, classification.direct, marketValue),
          marketValue,
          1,
        );
      } else {
        unclassified.addConverted(marketValue);
        contribute(null, marketValue, 1, classification.reason);
      }
      contributions.push(...parts.values());
    }

    let undrawnCashDebt: FxAggregate | null = null;
    if (cashAccounts.length > 0) {
      const { aggregate, balances } =
        await this.portfolioCalculationService.computeTotalCashValue(
          cashAccounts,
          new Map(),
          defaultCurrency,
          rateCache,
          places,
        );
      agg.merge(aggregate);
      // Overdrafts net against deposits; a slice cannot be negative, so net
      // debt is left out, as the by-security allocation leaves it out.
      if (aggregate.sign > 0) {
        const bucketId = add(directMap, ACCOUNT_CASH_BUCKET, aggregate);
        for (const { account, value } of balances) {
          contributions.push({
            bucketId,
            source: { kind: "cashAccount", account },
            value,
            fullValue: value,
            weight: 1,
          });
        }
      } else {
        if (aggregate.sign < 0) undrawnCashDebt = aggregate;
        // Its amount comes back out of `knownSubtotal`, the base of the shares;
        // its missing rates stay.
        agg.mergeNegated(aggregate);
      }
    }

    const totalDirect = FxAggregate.sum(
      [...directMap.values()].map((v) => v.value),
    );
    const totalEtf = FxAggregate.sum([...etfMap.values()].map((v) => v.value));
    const total = FxAggregate.sum([totalDirect, totalEtf, unclassified]);

    const allKeys = new Set([...directMap.keys(), ...etfMap.keys()]);
    const items: LookThroughItem<K>[] = [];
    for (const mapKey of allKeys) {
      const direct = directMap.get(mapKey);
      const etf = etfMap.get(mapKey);
      const dv = direct?.value ?? new FxAggregate();
      const ev = etf?.value ?? new FxAggregate();
      const bucket = FxAggregate.sum([dv, ev]);
      items.push({
        id: mapKey,
        // For a typed name, the manual breakdown's spelling wins over an
        // inferred default's; a canonical bucket carries its label either way.
        name: etf?.name ?? direct?.name ?? mapKey,
        key: etf?.key ?? direct?.key ?? null,
        directValue: dv.knownSubtotalAt(places),
        etfValue: ev.knownSubtotalAt(places),
        totalValue: bucket.knownSubtotalAt(places),
        percentage: percentOf(bucket, total),
        exact: bucket,
      });
    }

    items.sort((a, b) => b.totalValue - a.totalValue);

    return {
      items,
      // Withheld while a holding was left out; weights are over the known part.
      totalPortfolioValue: agg.isComplete
        ? total.knownSubtotalAt(places)
        : null,
      totalDirectValue: totalDirect.knownSubtotalAt(places),
      totalEtfValue: totalEtf.knownSubtotalAt(places),
      unclassifiedValue: unclassified.knownSubtotalAt(places),
      unclassifiedPercentage: percentOf(unclassified, total),
      detail: {
        unclassified,
        total,
        places,
        currencyCode: defaultCurrency,
        contributions,
        accounts,
        undrawnCashDebt,
        undrawnSymbols: [...undrawnShorts].sort(),
      },
      ...completenessOf(agg, unpriced, places),
    };
  }

  /**
   * The rollup behind one view of the allocation report, with the parts each
   * bucket is made of. The asset class and country views are the calls their
   * charts make; By security gives each security its own bucket and leaves out
   * short positions, as `buildAllocation` does.
   */
  async getLookThrough(
    view: AllocationView,
    userId: string,
    accountIds?: string[],
  ): Promise<LookThroughResult<string>> {
    if (view === "assetClass") {
      return this.assetClassLookThrough(userId, accountIds);
    }
    if (view === "country") return this.countryLookThrough(userId, accountIds);
    return this.computeLookThrough<string>(
      userId,
      accountIds,
      undefined,
      (sec) => ({ direct: sec.id }),
      (name) =>
        name === ACCOUNT_CASH_BUCKET
          ? { key: "cash", label: ACCOUNT_CASH_BUCKET }
          : { key: name, label: name },
      undefined,
      true,
    );
  }

  /** `accounts` with each linked pair's other half, where the reader may open it. */
  private async withLinkedAccounts(
    userId: string,
    accounts: Account[],
  ): Promise<Account[]> {
    const linkedIds = missingLinkedHalves(accounts);
    if (linkedIds.length === 0) return accounts;
    const linked = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Account).find({
        where: {
          id: In(linkedIds),
          userId,
          accountType: AccountType.INVESTMENT,
        },
      }),
    );
    return [...accounts, ...linked];
  }

  /** A rate cache holding the live rate of every currency the accounts use. */
  private async fetchLiveRates(
    ...scope: Parameters<LiveRates>
  ): Promise<FxRateCache> {
    const rates: FxRateCache = new Map();
    await this.portfolioCalculationService.primeLiveRates(rates, ...scope);
    return rates;
  }

  /**
   * Both look-through breakdowns in the compact shape the AI Assistant and MCP
   * `get_portfolio_summary` tools return. Shared by the two surfaces (CLAUDE.md
   * repo rule) so they can never drift.
   *
   * Only the largest `MAX_LLM_LOOK_THROUGH_ITEMS` buckets are listed; the tail
   * is folded into `unclassifiedValue` alongside the genuinely unclassified
   * value, which is exactly how the UI renders its "Other" slice.
   */
  async getLlmLookThrough(
    userId: string,
    accountIds?: string[],
  ): Promise<LlmLookThrough> {
    // One lookup for both: were each to make its own, one could fail and leave
    // the breakdowns at different rates, or one of them short of a holding.
    let shared: Promise<FxRateCache> | undefined;
    const liveRates: LiveRates = (...scope) =>
      (shared ??= this.fetchLiveRates(...scope));
    const [countries, assetClasses] = await Promise.all([
      this.countryLookThrough(userId, accountIds, undefined, liveRates),
      this.assetClassLookThrough(userId, accountIds, undefined, liveRates),
    ]);

    // Both rollups value the same accounts, holdings and cash at the same
    // rates, so one total and one completeness answer for either.
    const {
      totalPortfolioValue,
      knownSubtotal,
      valuationComplete,
      pricesComplete,
      fxComplete,
      unpricedSecurityIds,
      unpricedSymbols,
      missingRatePairs,
    } = assetClasses;
    return {
      totalPortfolioValue,
      knownSubtotal,
      valuationComplete,
      pricesComplete,
      fxComplete,
      unpricedSecurityIds,
      unpricedSymbols,
      missingRatePairs,
      byCountry: toLlmBreakdown(countries),
      byAssetClass: toLlmBreakdown(assetClasses),
    };
  }
}
