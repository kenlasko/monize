/**
 * One amount converted at one rate, held as the two decimals it is made of
 * rather than as their double product, so an accumulator can fold it exactly
 * (INV-REPORT-005, `docs/specs/report-rounding-and-aggregation.md` section 7).
 *
 * A double holds about fifteen significant digits, and a converted amount can
 * need more: an amount at four places times a rate at ten is a decimal of
 * fourteen places, so 12,345.6789 at 1.2345678901 has eighteen significant
 * digits and its double drops the last ones. Dividing by a rate (a row's own
 * settled rate, an inverse market rate) is worse: the quotient has no finite
 * decimal at all, and its double carries the error of the division.
 * `FxAggregate` used to hold each such double at its own digits, so a sum
 * whose exact value sat on a midpoint could read a unit off.
 *
 * Here a product is exact: `unitsAt` multiplies the two decimals in a
 * `BigInt`. A quotient is the exact decimal quotient rounded once, half away
 * from zero, at the scale it is read at (the accumulator's twenty places),
 * which is as close as any decimal can hold it. `value` is the double a caller
 * that needs a number (a sort, a ratio, a chart point) still reads.
 *
 * The decimals are the shortest strings their doubles print as
 * (`toExponential`), which are the stored `NUMERIC` values they were read
 * from: an amount has at most eight places and a stored rate ten.
 */
import type { FxRateResolution } from "./time-series/fx-rate-resolver";

/** The most places a stored amount has (`NUMERIC(24,8)`, `MONEY_SCALE`). */
const STORED_AMOUNT_PLACES = 8;
/** The most places a stored rate has (`NUMERIC(20,10)`, `FX_RATE_DECIMALS`). */
const STORED_RATE_PLACES = 10;

export class FxConversion {
  private constructor(
    private readonly amount: number,
    private readonly multiplier: number,
    private readonly divisor: number,
  ) {}

  /** `amount` times `rate`. */
  static multiply(amount: number, rate: number): FxConversion {
    return new FxConversion(amount, rate, 1);
  }

  /** `amount` divided by `divisor` (an inverse rate, a row's own rate). */
  static divide(amount: number, divisor: number): FxConversion {
    return new FxConversion(amount, 1, divisor);
  }

  /** Apply a market observation without losing the divisor of an inverse rate. */
  static fromRateResolution(
    amount: number,
    resolution: FxRateResolution,
  ): FxConversion | null {
    if (resolution.rate === null) return null;
    if (resolution.direction === "inverse" && resolution.observedRate) {
      return FxConversion.divide(amount, resolution.observedRate);
    }
    return FxConversion.multiply(amount, resolution.rate);
  }

  /**
   * `amount` times `multiplier` over `divisor`: a line of a transfer at the
   * two amounts the transfer moved (received over sent).
   */
  static ratio(
    amount: number,
    multiplier: number,
    divisor: number,
  ): FxConversion {
    return new FxConversion(amount, multiplier, divisor);
  }

  /** An amount already in the target currency: times one, exactly. */
  static identity(amount: number): FxConversion {
    return new FxConversion(amount, 1, 1);
  }

  /** The converted amount as a double, for a caller that needs a number. */
  get value(): number {
    if (this.divisor === 1) return this.amount * this.multiplier;
    if (this.multiplier === 1) return this.amount / this.divisor;
    return (this.amount * this.multiplier) / this.divisor;
  }

  /** False when a part has no finite decimal, or the divisor is zero. */
  get isFinite(): boolean {
    return (
      Number.isFinite(this.amount) &&
      Number.isFinite(this.multiplier) &&
      Number.isFinite(this.divisor) &&
      this.divisor !== 0
    );
  }

  /**
   * True when a part was computed in floats rather than read from a stored
   * decimal: an amount with more places than any stored amount (eight), or
   * a rate with more than a stored rate (ten). Its last digits may be noise
   * (41919.852249999996 for .85225), so an aggregate holding it is read with
   * `roundMoney`'s nudge rather than in integers.
   */
  get hasComputedParts(): boolean {
    return (
      decimalOf(this.amount).scale > STORED_AMOUNT_PLACES ||
      decimalOf(this.multiplier).scale > STORED_RATE_PLACES ||
      decimalOf(this.divisor).scale > STORED_RATE_PLACES
    );
  }

  /**
   * The same rate applied to `amount`: a conversion of one unit
   * (`conversionAtDate(1, ...)`) read as a rate, applied to a subtotal without
   * collapsing its divisor into a double reciprocal.
   */
  withAmount(amount: number): FxConversion {
    return new FxConversion(amount, this.multiplier, this.divisor);
  }

  /** The same conversion of the negated amount. */
  negated(): FxConversion {
    return new FxConversion(-this.amount, this.multiplier, this.divisor);
  }

  /**
   * The converted amount as a whole count of `10^-scale` units: a product
   * exactly (rounded half away from zero only where it has more than `scale`
   * places), a quotient rounded once at `scale`. Finite conversions only.
   */
  unitsAt(scale: number): bigint {
    const a = decimalOf(this.amount);
    const m = decimalOf(this.multiplier);
    const d = decimalOf(this.divisor);
    if (a.digits === 0n || m.digits === 0n) return 0n;
    // (A / 10^as)(M / 10^ms) / (D / 10^ds) in units of 10^-scale is
    // A * M * 10^(ds + scale) / (D * 10^(as + ms)).
    let numerator = a.digits * m.digits * 10n ** BigInt(d.scale + scale);
    let denominator = d.digits * 10n ** BigInt(a.scale + m.scale);
    if (denominator < 0n) {
      numerator = -numerator;
      denominator = -denominator;
    }
    return divideHalfAway(numerator, denominator);
  }
}

/** A finite double as the exact decimal its shortest string prints. */
export function decimalOf(value: number): { digits: bigint; scale: number } {
  if (value === 0) return { digits: 0n, scale: 0 };
  const [mantissa, exponent] = value.toExponential().split("e");
  const negative = mantissa.startsWith("-");
  const unsigned = negative ? mantissa.slice(1) : mantissa;
  const [whole, fraction = ""] = unsigned.split(".");
  let digits = BigInt(whole + fraction);
  let scale = fraction.length - Number(exponent);
  if (scale < 0) {
    digits *= 10n ** BigInt(-scale);
    scale = 0;
  }
  return { digits: negative ? -digits : digits, scale };
}

/** `numerator / denominator` (denominator positive), half away from zero. */
function divideHalfAway(numerator: bigint, denominator: bigint): bigint {
  const magnitude = numerator < 0n ? -numerator : numerator;
  const quotient = magnitude / denominator;
  const rounded =
    (magnitude - quotient * denominator) * 2n >= denominator
      ? quotient + 1n
      : quotient;
  return numerator < 0n ? -rounded : rounded;
}
