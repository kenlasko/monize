import { BondErrorParams } from "../bond-errors";
import { BenchmarkData } from "../domain/benchmark";
import { BusinessDayCalendar } from "../domain/business-day-calendar";
import { BondTerms } from "../domain/bond-terms";

export type RateSource = "TERMS" | "ANNOUNCED" | "DERIVED" | "PROJECTED";

export type EarlyRedemptionRefusal =
  | "NOT_REDEEMABLE"
  | "TOO_EARLY"
  | "TOO_LATE"
  | "RECORD_DAY"
  | "MATURED"
  | "RATE_UNKNOWN"
  | "TERMS_INCOMPLETE";

/** OPEN: before maturity; MATURED: on or after it; REFUSED: no valuation is possible (see `refusal`). */
export type BondLotStatus = "OPEN" | "MATURED" | "REFUSED";

/** A lot the terms do not allow to value at all; every figure of the valuation is then null. */
export type BondValuationRefusal =
  | {
      readonly code: "PURCHASE_OUTSIDE_SALE_WINDOW";
      readonly params: {
        readonly from: string;
        readonly to: string;
        readonly purchaseDate: string;
      };
    }
  /** A lot of a MARKETABLE series whose purchase date is on or after its maturity. */
  | {
      readonly code: "PURCHASE_AFTER_MATURITY";
      readonly params: {
        readonly maturityDate: string;
        readonly purchaseDate: string;
      };
    };

export interface BondEngineInput {
  readonly terms: BondTerms;
  readonly termsVersion: number;
  /** Announced rate fractions by period number; an announced rate wins (spec 2.2). */
  readonly announcedRates: ReadonlyMap<number, string>;
  /** Stored observations by benchmark id; the caller loads them, the engine never fetches. */
  readonly benchmarks: ReadonlyMap<string, BenchmarkData>;
  /** Calendars by id (a `CalendarRegistry.asMap()`); an unknown id makes the terms incomplete. */
  readonly calendars: ReadonlyMap<string, BusinessDayCalendar>;
  readonly lot: {
    readonly purchaseDate: string;
    readonly quantity: number;
    /**
     * True when the purchase date is a stand-in (an unpaired transfer in): the
     * real purchase was inside the sale window, so the window is not checked.
     */
    readonly purchaseDateAssumed?: boolean;
    /**
     * What the lot cost, net of accrued interest, as exact text; null or absent
     * when unknown. A discount instrument's principal is then this cost and its
     * discount accrues from the later of the purchase date and the issue date;
     * every other instrument ignores it.
     */
    readonly cost?: string | null;
  };
  readonly asOf: string;
  /** Benchmark value assumed for periods that have not started and have no data. */
  readonly projection?: ReadonlyMap<string, string>;
}

export interface MissingObservation {
  readonly benchmarkId: string;
  /** `YYYY-MM` for a monthly series, the observation day for a step series. */
  readonly observation: string;
  /** Null when the benchmark itself is absent from the input. */
  readonly publisher: string | null;
}

export interface CashFlow {
  /** The day the money is paid: the period end, or the next business day when the schedule adjusts payments. */
  readonly date: string;
  /**
   * The end of the period the flow pays for, unadjusted: interest accrues to it
   * whatever the payment day. Set only when the payment is adjusted (`date` is
   * then after it); absent means the accrual ended on `date`: read it through
   * `accrualEndOf`.
   */
  readonly accrualEndDate?: string;
  readonly type: "INTEREST" | "PRINCIPAL";
  /** The whole lot, in the terms' money decimals; null only when `status` is UNKNOWN. */
  readonly amount: string | null;
  /**
   * UNKNOWN: the flow will happen but a rate it depends on is neither stored nor
   * assumable, so its amount cannot be worked out. Never dropped.
   */
  readonly status: "KNOWN" | "PROJECTED" | "UNKNOWN";
  readonly period: number;
}

/** The day the interest of a flow accrued to: `accrualEndDate`, else its payment `date`. */
export function accrualEndOf(flow: CashFlow): string {
  return flow.accrualEndDate ?? flow.date;
}

/** The terms' rate rule as stated, in plain fields; fractions are strings. */
export interface RateRuleDescription {
  readonly type:
    | "FIXED"
    | "BENCHMARK_PLUS_SPREAD"
    | "INFLATION_PLUS_MARGIN_AS_RATE"
    | "ZERO_COUPON_DISCOUNT"
    | "DAILY_INDEX_PLUS_SPREAD"
    | "FIXED_PLUS_INFLATION_COMPOSITE";
  readonly benchmarkId: string | null;
  /** FIXED only. */
  readonly annualRate: string | null;
  readonly firstPeriodRate: string | null;
  /** The margin or spread; the fixed rate of a `FIXED_PLUS_INFLATION_COMPOSITE` rule. */
  readonly addend: string | null;
  readonly benchmarkFloor: string | null;
  /** `DAILY_INDEX_PLUS_SPREAD` only: the business days before a period's end whose auctions it does not use. */
  readonly lockoutBusinessDays?: number;
  /** `FIXED` only, when the rate is stated for the first periods alone: how many. */
  readonly validPeriods?: number;
}

export interface RateScheduleBenchmark {
  readonly benchmarkId: string;
  /** The YYYY-MM-DD or YYYY-MM key the observation rule computed. */
  readonly observation: string;
  /** Observed (or assumed, when PROJECTED); null when not published. */
  readonly value: string | null;
  /** After the benchmark floor; null when `value` is null. */
  readonly flooredValue: string | null;
}

/**
 * A run of consecutive days of a floating period with the same index: `from`
 * inclusive, `to` exclusive (the first day after the run), so a 91-day quarter is
 * a few runs, not 91.
 */
export interface DailyRateRun {
  readonly from: string;
  readonly to: string;
  /** The index in force, a fraction; null for a run of days with no index (not stored, none assumed). */
  readonly index: string | null;
  /** The annual rate of those days, `max(index + spread, floor)`, a fraction; null when `index` is. */
  readonly rate: string | null;
  /** What one day accrues per 100 of par, rounded to the terms' `dailyDecimals`; null when `index` is. */
  readonly dailyAccrual: string | null;
  /** True when the index is the assumed one, not a stored observation. */
  readonly projected: boolean;
}

export interface RateScheduleEntry {
  readonly index: number;
  readonly start: string;
  readonly end: string;
  readonly annualRate: string | null;
  readonly rateSource: RateSource | null;
  readonly benchmark: RateScheduleBenchmark | null;
  readonly addend: string | null;
  /**
   * Interest of the period per bond (spec 13.2), 10 decimal places, split by the
   * components of the rate. Each is null when the period's rate, or, for a
   * compounding bond, any earlier rate is unknown; a part that does not apply
   * is "0". `benchmarkPart + addendPart` equals `interest` for a benchmark period.
   */
  readonly interest: string | null;
  readonly fixedPart: string | null;
  readonly benchmarkPart: string | null;
  readonly addendPart: string | null;
  readonly announcedPart: string | null;
  /**
   * Only for a floating rate (`DAILY_INDEX_PLUS_SPREAD`), whose `annualRate` is
   * null: every day of the period, in runs. A run of days with no index has a
   * null `index`, `rate` and `dailyAccrual`.
   */
  readonly dailyRates?: readonly DailyRateRun[];
}

export interface BondValuation {
  readonly asOf: string;
  readonly seriesCode: string;
  readonly termsVersion: number;
  readonly quantity: number;
  readonly maturityDate: string;
  readonly status: BondLotStatus;
  /** Set only when `status` is REFUSED. */
  readonly refusal: BondValuationRefusal | null;
  /**
   * Present for every OPEN lot (null once matured or refused); `annualRate` and
   * `rateSource` are null while the rate of the period is unknown.
   */
  readonly currentPeriod: {
    readonly index: number;
    readonly start: string;
    readonly end: string;
    readonly annualRate: string | null;
    readonly rateSource: RateSource | null;
  } | null;
  readonly rateRule: RateRuleDescription;
  /** One entry per period of the lot. */
  readonly rateSchedule: readonly RateScheduleEntry[];
  /** Per bond: the base of the current period (the nominal for a coupon bond). */
  readonly principal: string | null;
  /**
   * Where a discount instrument's principal comes from: LOT_COST when the lot's
   * cost is known, ISSUE_PRICE otherwise. Null for any other instrument.
   */
  readonly principalBasis: "LOT_COST" | "ISSUE_PRICE" | null;
  /** Lot: gross value less nominal (capitalised plus current accrual when compounding). */
  readonly accruedInterest: string | null;
  /** Lot, before any early redemption penalty. */
  readonly grossValue: string | null;
  readonly earlyRedemptionValue: string | null;
  readonly earlyRedemptionRefusal: EarlyRedemptionRefusal | null;
  /**
   * Every cash flow (known, projected and UNKNOWN) dated on the earliest date
   * after `asOf`, for the lot; empty when matured or refused.
   */
  readonly nextPayment: readonly CashFlow[];
  /** Start of the next period when the rate reads a benchmark and one exists; null otherwise. */
  readonly nextRateReset: string | null;
  /** End of the current period when the bond compounds and it is not the last; null otherwise. */
  readonly nextCapitalization: string | null;
  /** Cash flows after `asOf`, every rate they depend on known. */
  readonly knownCashflows: readonly CashFlow[];
  /** Cash flows after `asOf` that are not known: PROJECTED, and UNKNOWN with a null amount. */
  readonly projectedCashflows: readonly CashFlow[];
  readonly maturityValueKnown: string | null;
  /** Set only when a projected rate is involved; null otherwise. */
  readonly maturityValueProjected: string | null;
  readonly projectionAssumptions: readonly ProjectionAssumption[];
  /** Benchmarks a future period needs for which there is neither a stored observation nor an assumption. */
  readonly projectionMissing: readonly {
    readonly benchmarkId: string;
    readonly publisher: string | null;
  }[];
  readonly dataCompleteness: {
    readonly termsComplete: boolean;
    readonly referenceDataComplete: boolean;
    readonly earlyRedemptionTermsComplete: boolean;
  };
  readonly missing: readonly MissingObservation[];
  readonly valuationComplete: boolean;
}

/**
 * A benchmark value assumed for every period that has not started. Structured,
 * never a sentence: the client composes the user-facing text from its catalog.
 */
export interface ProjectionAssumption {
  readonly benchmarkId: string;
  /** The assumed value as a fraction, e.g. "0.0290". */
  readonly value: string;
  readonly basis: "SUPPLIED" | "LATEST_OBSERVATION";
  /** The YYYY-MM-DD or YYYY-MM the value came from; null when SUPPLIED. */
  readonly observation: string | null;
  /**
   * Present for an assumed annual inflation of an indexed principal: later
   * months are the newest stored level times `1 + value x months / 12` (simple
   * annual growth, not compounding); absent for a rate assumption.
   */
  readonly growth?: "SIMPLE_ANNUAL";
}

export type BondEngineErrorCode =
  | "QUANTITY_INVALID"
  | "DATE_INVALID"
  | "AS_OF_BEFORE_PURCHASE"
  | "BENCHMARK_NOT_READ"
  | "DECIMAL_INVALID";

/**
 * The input or stored data is unusable. `code` and `params` are what a client is
 * told (translated by the controller); `message` is English for the logs only
 * and must never reach a user.
 */
export class BondEngineError extends Error {
  constructor(
    readonly code: BondEngineErrorCode,
    readonly params: BondErrorParams,
    message: string,
  ) {
    super(message);
    this.name = "BondEngineError";
  }
}
