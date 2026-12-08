import type { BondTerms } from "./bond-terms";
import {
  BondTermsError,
  decimal,
  integer,
  object,
  primitive,
  text,
} from "./terms-readers";
import { ExactDecimal } from "./exact-decimal";

/**
 * A rate made of a fixed rate and the semiannual value of a benchmark
 * (`docs/specs/us-savings-bonds.md` 3.3):
 * `max(0, round(fixedRate + 2 x i + fixedRate x i, rateDecimals))`, `i` the
 * value of the `STEP` benchmark in force on the first day of the period. The
 * benchmark value may be negative; the rate never is.
 */
export interface CompositeRule {
  readonly type: "FIXED_PLUS_INFLATION_COMPOSITE";
  readonly fixedRate: string;
  readonly benchmarkId: string;
  readonly rateDecimals: number;
}

/**
 * At the end of the period that ends `months` after the lot's first period
 * starts, the value is at least `multiple` times the purchase price; later
 * periods compound from the raised value (spec 3.7).
 */
export interface ValueFloor {
  readonly type: "GUARANTEED_MULTIPLE_AT_MONTHS";
  readonly months: number;
  readonly multiple: string;
}

/** The most decimals a composite rate is rounded to (a bound against a hostile document). */
const MAX_RATE_DECIMALS = 10;

export function parseCompositeRule(
  value: unknown,
  path: string,
): CompositeRule {
  const r = object(value, path, [
    "type",
    "fixedRate",
    "benchmarkId",
    "rateDecimals",
  ]);
  const rateDecimals = integer(r.rateDecimals, `${path}.rateDecimals`, 0);
  if (rateDecimals > MAX_RATE_DECIMALS) {
    throw new BondTermsError(
      `${path}.rateDecimals`,
      `must be at most ${MAX_RATE_DECIMALS}`,
    );
  }
  return {
    type: "FIXED_PLUS_INFLATION_COMPOSITE",
    fixedRate: decimal(r.fixedRate, `${path}.fixedRate`),
    benchmarkId: text(r.benchmarkId, `${path}.benchmarkId`),
    rateDecimals,
  };
}

export function parseValueFloor(value: unknown, path: string): ValueFloor {
  const type = primitive(value, path, [
    "GUARANTEED_MULTIPLE_AT_MONTHS",
  ] as const);
  const f = object(value, path, ["type", "months", "multiple"]);
  const multiple = decimal(f.multiple, `${path}.multiple`);
  if (ExactDecimal.parse(multiple).isZero()) {
    throw new BondTermsError(`${path}.multiple`, "must be positive");
  }
  return { type, months: integer(f.months, `${path}.months`, 1), multiple };
}

/** True for the accrual that adds interest on the first day of each month (spec 3.2). */
export function isMonthlyCompound(terms: Pick<BondTerms, "accrual">): boolean {
  return terms.accrual.type === "WHOLE_MONTHS_COMPOUND";
}

/**
 * What `WHOLE_MONTHS_COMPOUND` needs beside it, and what exists only with it
 * (`docs/specs/us-savings-bonds.md` 3.2, 3.6, 3.7): the value of a reference
 * amount is rounded at each period end, so the schedule is counted from the
 * first of the purchase month, the interest capitalises with the base rounded
 * per period, and the rounding basis is `REFERENCE_AMOUNT`.
 */
export function assertMonthlyConsistent(terms: BondTerms): void {
  const {
    schedule,
    capitalization,
    rounding,
    principalRule,
    rateRule,
    redemption,
    valueFloor,
  } = terms;
  const monthly = isMonthlyCompound(terms);
  const penalties = redemption.type === "ON_DEMAND" ? redemption.penalties : [];
  if (!monthly) {
    if (penalties.some((p) => p.type === "FORFEIT_LAST_MONTHS_INTEREST")) {
      throw new BondTermsError(
        "terms.redemption.penalties",
        "FORFEIT_LAST_MONTHS_INTEREST needs the WHOLE_MONTHS_COMPOUND accrual",
      );
    }
    if (valueFloor !== undefined) {
      throw new BondTermsError(
        "terms.valueFloor",
        "a value floor needs the WHOLE_MONTHS_COMPOUND accrual",
      );
    }
    return;
  }
  if (
    schedule.anchor !== "LOT_PURCHASE_DATE" ||
    schedule.rollDay !== "FIRST_OF_PURCHASE_MONTH"
  ) {
    throw new BondTermsError(
      "terms.schedule.rollDay",
      "WHOLE_MONTHS_COMPOUND needs a LOT_PURCHASE_DATE schedule with rollDay FIRST_OF_PURCHASE_MONTH",
    );
  }
  if (
    capitalization.type !== "COMPOUND_AT_PERIOD_END" ||
    capitalization.baseRounding !== "PER_PERIOD"
  ) {
    throw new BondTermsError(
      "terms.capitalization",
      "WHOLE_MONTHS_COMPOUND compounds at each period end with the base rounded (COMPOUND_AT_PERIOD_END, PER_PERIOD)",
    );
  }
  if (rounding.basis !== "REFERENCE_AMOUNT") {
    throw new BondTermsError(
      "terms.rounding.basis",
      "WHOLE_MONTHS_COMPOUND rounds the value of a reference amount (REFERENCE_AMOUNT)",
    );
  }
  if (principalRule.type !== "FIXED_NOMINAL") {
    throw new BondTermsError(
      "terms.principalRule",
      "WHOLE_MONTHS_COMPOUND needs a FIXED_NOMINAL principal",
    );
  }
  if (
    rateRule.type === "ZERO_COUPON_DISCOUNT" ||
    rateRule.type === "DAILY_INDEX_PLUS_SPREAD"
  ) {
    throw new BondTermsError(
      "terms.rateRule",
      "WHOLE_MONTHS_COMPOUND needs a rate rule with one annual rate per period",
    );
  }
  if (
    valueFloor !== undefined &&
    (valueFloor.months % schedule.periodMonths !== 0 ||
      valueFloor.months > schedule.periodMonths * schedule.periodCount)
  ) {
    throw new BondTermsError(
      "terms.valueFloor.months",
      "must be the end of a period of the schedule",
    );
  }
}
