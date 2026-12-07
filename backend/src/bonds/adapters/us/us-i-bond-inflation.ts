import {
  BenchmarkFetchError,
  BenchmarkFetchResult,
  BenchmarkObservation,
  BondFetch,
} from "../../bond-adapter";
import { addDays, isValidYMD } from "../../domain/calendar-date";
import { ExactDecimal } from "../../domain/exact-decimal";

/** The only host the Series I inflation fetch talks to. */
export const FISCAL_DATA_HOST = "api.fiscaldata.treasury.gov";
const DATASET_PATH =
  "/services/api/fiscal_service/v1/accounting/od/i_bonds_interest_rates";
/**
 * The issue month whose rows are read: the first Series I bonds, which have a
 * row for every earning period since September 1998 (each row of every issue
 * month restates the inflation rate of its period). They mature in September
 * 2028; `docs/specs/us-savings-bonds.md` section 10.
 */
export const OLDEST_ISSUE_MONTH = "1998-09";
/** Rows per page: two a year since 1998 fit in one. */
const PAGE_SIZE = 200;
export const I_BOND_INFLATION_URL =
  `https://${FISCAL_DATA_HOST}${DATASET_PATH}` +
  `?filter=issue_year_month:eq:${OLDEST_ISSUE_MONTH}` +
  `&sort=earning_period_start&page%5Bsize%5D=${PAGE_SIZE}`;
const MAX_BYTES = 1024 * 1024;
/** A rate in percent with two decimals, as the dataset writes it; inflation may be negative. */
const PERCENT = /^-?\d{1,2}\.\d{2}$/;
const HUNDRED = ExactDecimal.fromInt(100);
/** The composite rate is rounded to two decimals of a percent (31 CFR 359.14). */
const COMPOSITE_PLACES = 4;

function refuse(reason: string): BenchmarkFetchError {
  return new BenchmarkFetchError(`Series I inflation: ${reason}`);
}

function objectOf(value: unknown, what: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw refuse(`${what} is not an object`);
  }
  return value as Record<string, unknown>;
}

function text(row: Record<string, unknown>, field: string): string {
  const value = row[field];
  if (typeof value !== "string") throw refuse(`${field} is not a string`);
  return value.trim();
}

function percentOf(row: Record<string, unknown>, field: string): ExactDecimal {
  const value = text(row, field);
  if (!PERCENT.test(value)) throw refuse(`${field} is not a percent`);
  return ExactDecimal.parse(value).div(HUNDRED);
}

function dateOf(row: Record<string, unknown>, field: string): string {
  const value = text(row, field);
  if (!isValidYMD(value)) throw refuse(`${field} is not a date`);
  return value;
}

/** `max(0, round(f + 2i + f x i, 4))`: the composite rate of 31 CFR 359.14. */
export function compositeRate(
  fixed: ExactDecimal,
  inflation: ExactDecimal,
): ExactDecimal {
  const rate = fixed
    .add(inflation.mul(ExactDecimal.fromInt(2)))
    .add(fixed.mul(inflation))
    .round(COMPOSITE_PLACES, "HALF_UP");
  return rate.isNegative() ? ExactDecimal.ZERO : rate;
}

/**
 * The semiannual inflation rates of a Fiscal Data answer, one observation per
 * earning period, dated its first day, as a fraction ("0.0204"; negative kept).
 * Each row's combined rate is the composite of its fixed and inflation rates
 * (spec 3.3), so a row that disagrees is refused; so is a row of another issue
 * month, a period that does not start on the first of a month, does not follow
 * the one before it to the day (a missing or repeated period) or starts after
 * `today`, a truncated answer and one with no rows. Returns the observations
 * and the end of the newest period.
 */
export function parseIBondInflation(
  body: string,
  today: string,
): { observations: BenchmarkObservation[]; coveredThrough: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw refuse("the answer is not JSON");
  }
  const root = objectOf(parsed, "the answer");
  if (!Array.isArray(root.data)) throw refuse("the answer has no data array");
  const meta = objectOf(root.meta, "meta");
  if (meta["total-count"] !== root.data.length) {
    throw refuse("the answer does not hold every row");
  }
  const observations: BenchmarkObservation[] = [];
  let previousEnd: string | null = null;
  for (const item of root.data) {
    const row = objectOf(item, "a data row");
    if (text(row, "issue_year_month") !== OLDEST_ISSUE_MONTH) {
      throw refuse("a row of another issue month");
    }
    const start = dateOf(row, "earning_period_start");
    const end = dateOf(row, "earning_period_end");
    if (!start.endsWith("-01") || end < start) {
      throw refuse(`malformed earning period ${start}`);
    }
    if (previousEnd !== null && start !== addDays(previousEnd, 1)) {
      throw refuse(`the period of ${start} does not follow ${previousEnd}`);
    }
    if (start > today) throw refuse(`${start} is after ${today}`);
    const fixed = percentOf(row, "fixed_rate");
    const inflation = percentOf(row, "semi_annual_inflation_rate");
    const combined = percentOf(row, "combined_rate");
    if (compositeRate(fixed, inflation).cmp(combined) !== 0) {
      throw refuse(`the combined rate of ${start} is not the composite`);
    }
    observations.push({
      observationDate: start,
      value: inflation.toTrimmedString(6, 0),
      publishedOn: null,
    });
    previousEnd = end;
  }
  if (previousEnd === null) throw refuse("no rows");
  return { observations, coveredThrough: previousEnd };
}

/** Every semiannual inflation rate since 1998; `coveredThrough` the end of the newest earning period. */
export async function fetchIBondInflation(
  get: BondFetch,
  today: string,
): Promise<BenchmarkFetchResult> {
  const url = I_BOND_INFLATION_URL;
  const response = await get(url);
  if (response.status !== 200) {
    throw refuse(`${url} answered HTTP ${response.status}`);
  }
  if (
    response.url !== undefined &&
    new URL(response.url).hostname !== FISCAL_DATA_HOST
  ) {
    throw refuse("the answer came from another host");
  }
  if (response.body.byteLength > MAX_BYTES) {
    throw refuse("the answer is too large");
  }
  const { observations, coveredThrough } = parseIBondInflation(
    new TextDecoder("utf-8").decode(response.body),
    today,
  );
  return { observations, coveredThrough, sourceUrl: url };
}
