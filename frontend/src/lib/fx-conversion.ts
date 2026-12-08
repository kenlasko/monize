/**
 * One amount converted at one rate, held as the decimals it is made of rather
 * than as their double product, so `sumConverted` can fold it exactly: the
 * client's twin of the server's `FxConversion`
 * (`backend/src/common/fx-conversion.ts`, INV-REPORT-005).
 *
 * A double holds about fifteen significant digits; an amount at four places
 * times a rate at ten can need eighteen, and a division by a rate (an inverse
 * rate) has no finite decimal at all. `unitsAt` multiplies the decimals in a
 * `BigInt` and rounds a quotient once, half away from zero, at the scale it is
 * read at. `value` is the double a caller that needs a number (a chart point,
 * a sort, a cell) still reads.
 */
/** The most places a stored amount has (`NUMERIC(24,8)`). */
const STORED_AMOUNT_PLACES = 8;
/** The most places a stored rate has (`NUMERIC(20,10)`). */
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

  /** `amount` divided by `divisor` (an inverse rate). */
  static divide(amount: number, divisor: number): FxConversion {
    return new FxConversion(amount, 1, divisor);
  }

  /** An amount already in the target currency. */
  static identity(amount: number): FxConversion {
    return new FxConversion(amount, 1, 1);
  }

  /** The converted amount as a double. */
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
   * decimal: an amount with more places than any stored amount (eight), or a
   * rate with more than a stored rate (ten). Its last digits may be noise
   * (41919.852249999996 for .85225), so a sum holding it is read with
   * `roundMoney`'s nudge rather than in integers, as the server's twin is.
   */
  get hasComputedParts(): boolean {
    return (
      decimalOf(this.amount).scale > STORED_AMOUNT_PLACES ||
      decimalOf(this.multiplier).scale > STORED_RATE_PLACES ||
      decimalOf(this.divisor).scale > STORED_RATE_PLACES
    );
  }

  /** The same conversion of the negated amount. */
  negated(): FxConversion {
    return new FxConversion(-this.amount, this.multiplier, this.divisor);
  }

  /**
   * The converted amount as a whole count of `10^-scale` units: a product
   * exactly (rounded half away from zero only past `scale` places), a
   * quotient rounded once at `scale`. Finite conversions only.
   */
  unitsAt(scale: number): bigint {
    const zero = BigInt(0);
    const ten = BigInt(10);
    const a = decimalOf(this.amount);
    const m = decimalOf(this.multiplier);
    const d = decimalOf(this.divisor);
    if (a.digits === zero || m.digits === zero) return zero;
    let numerator = a.digits * m.digits * ten ** BigInt(d.scale + scale);
    let denominator = d.digits * ten ** BigInt(a.scale + m.scale);
    if (denominator < zero) {
      numerator = -numerator;
      denominator = -denominator;
    }
    return divideHalfAway(numerator, denominator);
  }
}

/** A finite double as the exact decimal its shortest string prints. */
export function decimalOf(value: number): { digits: bigint; scale: number } {
  if (value === 0) return { digits: BigInt(0), scale: 0 };
  const [mantissa, exponent] = value.toExponential().split('e');
  const negative = mantissa.startsWith('-');
  const unsigned = negative ? mantissa.slice(1) : mantissa;
  const [whole, fraction = ''] = unsigned.split('.');
  let digits = BigInt(whole + fraction);
  let scale = fraction.length - Number(exponent);
  if (scale < 0) {
    digits *= BigInt(10) ** BigInt(-scale);
    scale = 0;
  }
  return { digits: negative ? -digits : digits, scale };
}

/** `numerator / denominator` (denominator positive), half away from zero. */
function divideHalfAway(numerator: bigint, denominator: bigint): bigint {
  const zero = BigInt(0);
  const magnitude = numerator < zero ? -numerator : numerator;
  const quotient = magnitude / denominator;
  const rounded =
    (magnitude - quotient * denominator) * BigInt(2) >= denominator
      ? quotient + BigInt(1)
      : quotient;
  return numerator < zero ? -rounded : rounded;
}
