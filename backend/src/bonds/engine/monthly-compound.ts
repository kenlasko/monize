import { BondTerms } from "../domain/bond-terms";
import { parseYMD } from "../domain/calendar-date";
import { ExactDecimal } from "../domain/exact-decimal";
import { fractionalPower } from "../domain/exact-root";
import type { PricedPeriod } from "./accrual";
import { toMoney, unitsPerReference } from "./rounding";

/**
 * The `WHOLE_MONTHS_COMPOUND` accrual (`docs/specs/us-savings-bonds.md` 3.2):
 * the value of one reference amount of face is rounded at every period end and
 * on the first day of every month, and a unit's value is that figure divided by
 * the units of a reference amount, so `roundLot` scales it to the holding.
 * `periods` are always the lot's periods from the first, in order.
 */

function monthsOf(terms: BondTerms): number {
  const { schedule } = terms;
  if (schedule.anchor !== "LOT_PURCHASE_DATE") {
    throw new RangeError("WHOLE_MONTHS_COMPOUND needs a schedule in months");
  }
  return schedule.periodMonths;
}

/** What one whole period multiplies the value by: `1 + rate x periodMonths / 12`. */
function growthOf(terms: BondTerms, rate: ExactDecimal): ExactDecimal {
  return ExactDecimal.ONE.add(
    rate.mul(ExactDecimal.ratio(monthsOf(terms), 12)),
  );
}

function referenceAmountOf(terms: BondTerms): ExactDecimal {
  return unitsPerReference(terms).mul(
    ExactDecimal.parse(terms.instrument.faceValue),
  );
}

/** The value floor at the end of period `index`, when the terms name that end. */
function floored(
  terms: BondTerms,
  index: number,
  value: ExactDecimal,
): ExactDecimal {
  const floor = terms.valueFloor;
  if (floor === undefined || floor.months !== index * monthsOf(terms)) {
    return value;
  }
  return ExactDecimal.max(
    value,
    ExactDecimal.parse(floor.multiple).mul(referenceAmountOf(terms)),
  );
}

/** The value of a reference amount at the end of the last of `periods`, each period end rounded. */
function referenceBase(
  terms: BondTerms,
  periods: readonly PricedPeriod[],
): ExactDecimal {
  return periods.reduce(
    (value, { rate }, i) =>
      floored(terms, i + 1, toMoney(terms, value.mul(growthOf(terms, rate)))),
    referenceAmountOf(terms),
  );
}

/** The value of a reference amount `months` whole months into `current`, rounded. */
function referenceValue(
  terms: BondTerms,
  prior: readonly PricedPeriod[],
  current: PricedPeriod,
  months: number,
): ExactDecimal {
  const periodMonths = monthsOf(terms);
  if (months >= periodMonths) return referenceBase(terms, [...prior, current]);
  return toMoney(
    terms,
    referenceBase(terms, prior).mul(
      fractionalPower(growthOf(terms, current.rate), months, periodMonths),
    ),
  );
}

/** Whole calendar months from `start` to `asOf`, never negative. */
export function wholeMonthsBetween(start: string, asOf: string): number {
  const from = parseYMD(start);
  const to = parseYMD(asOf);
  const months =
    (to.year - from.year) * 12 +
    (to.month - from.month) -
    (to.day < from.day ? 1 : 0);
  return months < 0 ? 0 : months;
}

/** One unit's base after `periods`: the reference value over the units of a reference amount. */
export function monthlyUnitBase(
  terms: BondTerms,
  periods: readonly PricedPeriod[],
): ExactDecimal {
  return referenceBase(terms, periods).div(unitsPerReference(terms));
}

/** One unit's value on `asOf` inside `current`, before any penalty. */
export function monthlyUnitValue(
  terms: BondTerms,
  prior: readonly PricedPeriod[],
  current: PricedPeriod,
  asOf: string,
): ExactDecimal {
  return referenceValue(
    terms,
    prior,
    current,
    wholeMonthsBetween(current.period.start, asOf),
  ).div(unitsPerReference(terms));
}

/**
 * One unit's value `monthsBack` months before `asOf`, never earlier than the
 * start of the first period: what a redemption under
 * `FORFEIT_LAST_MONTHS_INTEREST` pays. The earlier month may fall in an earlier
 * period, whose own rate then applies.
 */
export function monthlyUnitValueBack(
  terms: BondTerms,
  prior: readonly PricedPeriod[],
  current: PricedPeriod,
  asOf: string,
  monthsBack: number,
): ExactDecimal {
  const periodMonths = monthsOf(terms);
  const elapsed =
    prior.length * periodMonths +
    wholeMonthsBetween(current.period.start, asOf);
  const target = elapsed > monthsBack ? elapsed - monthsBack : 0;
  const periods = [...prior, current];
  const complete = (target - (target % periodMonths)) / periodMonths;
  const at = complete < periods.length ? complete : periods.length - 1;
  return referenceValue(
    terms,
    periods.slice(0, at),
    periods[at],
    target - at * periodMonths,
  ).div(unitsPerReference(terms));
}

/** Whole months from the start of the first period to `asOf` inside `current`. */
export function monthsSinceStart(
  terms: BondTerms,
  prior: readonly PricedPeriod[],
  current: PricedPeriod,
  asOf: string,
): number {
  return (
    prior.length * monthsOf(terms) +
    wholeMonthsBetween(current.period.start, asOf)
  );
}
