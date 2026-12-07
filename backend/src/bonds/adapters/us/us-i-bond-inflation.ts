import {
  BenchmarkFetchError,
  BenchmarkFetchResult,
  BenchmarkObservation,
  BondFetch,
} from "../../bond-adapter";
import { addDays, isValidYMD } from "../../domain/calendar-date";
import { ExactDecimal } from "../../domain/exact-decimal";
import { jsonFieldReaders } from "./json-fields";

/** The only host the Series I inflation fetch talks to. */
export const FISCAL_DATA_HOST = "api.fiscaldata.treasury.gov";
const DATASET_PATH =
  "/services/api/fiscal_service/v1/accounting/od/i_bonds_interest_rates";
/**
 * The first issue month: the first Series I bonds, with a row for every earning
 * period from September 1998 to their maturity in September 2028 (each row of
 * every issue month restates the inflation rate of its period).
 */
export const OLDEST_ISSUE_MONTH = "1998-09";
/**
 * The issue months read are a chain from the oldest, one every 29 years: a bond
 * earns for 30, so each link's rows begin a year before the one before it
 * matures and the union covers every period since 1998 with no gap
 * (`docs/specs/us-savings-bonds.md` section 5).
 */
const CHAIN_STEP_YEARS = 29;
/** Rows per page: about 60 per issue month, so one page holds every link until the 2080s. */
const PAGE_SIZE = 1000;
/** The dataset, as the benchmark catalog names its source. */
export const I_BOND_INFLATION_URL = `https://${FISCAL_DATA_HOST}${DATASET_PATH}`;

/** The issue months of the chain that have begun by `today` (`YYYY-MM-DD`), oldest first. */
export function issueMonthsRead(today: string): string[] {
  const [year, month] = OLDEST_ISSUE_MONTH.split("-");
  const months: string[] = [];
  for (
    let y = Number(year);
    `${y}-${month}` <= today.slice(0, 7);
    y += CHAIN_STEP_YEARS
  ) {
    months.push(`${y}-${month}`);
  }
  return months;
}

/** The one GET of the rows of every issue month of the chain, ordered by issue month then period. */
export function iBondInflationUrl(today: string): string {
  return (
    `${I_BOND_INFLATION_URL}` +
    `?filter=issue_year_month:in:(${issueMonthsRead(today).join(",")})` +
    `&sort=issue_year_month,earning_period_start&page%5Bsize%5D=${PAGE_SIZE}`
  );
}

interface IssueMonthRates {
  readonly observations: BenchmarkObservation[];
  readonly coveredThrough: string;
}
const MAX_BYTES = 1024 * 1024;
/** A rate in percent with two decimals, as the dataset writes it; inflation may be negative. */
const PERCENT = /^-?\d{1,2}\.\d{2}$/;
const HUNDRED = ExactDecimal.fromInt(100);
/** The composite rate is rounded to two decimals of a percent (31 CFR 359.14). */
const COMPOSITE_PLACES = 4;

function refuse(reason: string): BenchmarkFetchError {
  return new BenchmarkFetchError(`Series I inflation: ${reason}`);
}

const { objectOf, text } = jsonFieldReaders(refuse);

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

/** The rows of one issue month, each checked; consecutive periods, none after `today`. */
function ratesOfIssueMonth(
  rows: readonly Record<string, unknown>[],
  today: string,
): IssueMonthRates {
  const observations: BenchmarkObservation[] = [];
  let previousEnd: string | null = null;
  for (const row of rows) {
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

/** The value in force on `day`: the newest observation dated on or before it. */
function valueOn(
  observations: readonly BenchmarkObservation[],
  day: string,
): string | null {
  let value: string | null = null;
  for (const o of observations) {
    if (o.observationDate > day) break;
    value = o.value;
  }
  return value;
}

/**
 * The semiannual inflation rates of a Fiscal Data answer, one observation per
 * earning period, dated its first day, as a fraction ("0.0204"; negative kept).
 * The rows are those of the issue months of `issueMonthsRead(today)`; each
 * row's combined rate is the composite of its fixed and inflation rates (spec
 * 3.3), so a row that disagrees is refused; so is a row of an issue month not
 * asked for, a period that does not start on the first of a month, does not
 * follow the one before it in its issue month to the day (a missing or
 * repeated period) or starts after `today`, a truncated answer and one with no
 * rows of the oldest issue month. A later link of the chain extends the
 * coverage: where it overlaps the periods already read it must state the same
 * rate, and it must begin by the day after them, so no period is left out. A later link
 * with no rows yet (published after its month begins) only leaves the coverage
 * where the older links end. Returns the observations and the end of the
 * newest period.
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
  const chain = issueMonthsRead(today);
  const byIssueMonth = new Map<string, Record<string, unknown>[]>(
    chain.map((month) => [month, []]),
  );
  for (const item of root.data) {
    const row = objectOf(item, "a data row");
    const rows = byIssueMonth.get(text(row, "issue_year_month"));
    if (rows === undefined) throw refuse("a row of another issue month");
    rows.push(row);
  }

  const [oldest, ...later] = chain;
  const merged = ratesOfIssueMonth(byIssueMonth.get(oldest) ?? [], today);
  const observations = [...merged.observations];
  let coveredThrough = merged.coveredThrough;
  for (const month of later) {
    const rows = byIssueMonth.get(month) ?? [];
    if (rows.length === 0) continue;
    const link = ratesOfIssueMonth(rows, today);
    const first = link.observations[0].observationDate;
    // The link's periods follow each other (checked), so the union has no gap
    // when the link begins by the day after the coverage so far.
    if (first > addDays(coveredThrough, 1)) {
      throw refuse(`issue month ${month} begins after ${coveredThrough}`);
    }
    for (const o of link.observations) {
      if (o.observationDate <= coveredThrough) {
        if (valueOn(observations, o.observationDate) !== o.value) {
          throw refuse(
            `issue month ${month} states another rate for ${o.observationDate}`,
          );
        }
      } else {
        observations.push(o);
      }
    }
    if (link.coveredThrough > coveredThrough) {
      coveredThrough = link.coveredThrough;
    }
  }
  return { observations, coveredThrough };
}

/** Every semiannual inflation rate since 1998; `coveredThrough` the end of the newest earning period. */
export async function fetchIBondInflation(
  get: BondFetch,
  today: string,
): Promise<BenchmarkFetchResult> {
  const url = iBondInflationUrl(today);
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
