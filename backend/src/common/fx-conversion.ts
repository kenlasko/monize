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

/** A finite double as the exact decimal it prints: `digits / 10^scale`. */
interface Decimal {
  readonly digits: bigint;
  readonly scale: number;
}

/**
 * The rate half of a conversion, with its decimals read once.
 *
 * A daily valuation converts every holding of a currency at one rate a day, so
 * reading the rate's digits per component was most of a thirty-year fold
 * (issue #3419). They are read on first use: a caller that only wants `value`
 * never pays for them.
 */
class ConversionRate {
  private decimals: { multiplier: Decimal; divisor: Decimal } | null = null;

  constructor(
    readonly multiplier: number,
    readonly divisor: number,
  ) {}

  get parts(): { multiplier: Decimal; divisor: Decimal } {
    this.decimals ??= {
      multiplier: decimalOf(this.multiplier),
      divisor: decimalOf(this.divisor),
    };
    return this.decimals;
  }
}

const IDENTITY_RATE = new ConversionRate(1, 1);

/**
 * The rate each market observation reads as. A resolution is never changed
 * once it is made (`resolveIndexedRate` shares it between lookups), so the
 * entry lives and dies with it.
 */
const resolutionRates = new WeakMap<FxRateResolution, ConversionRate>();

export class FxConversion {
  private constructor(
    private readonly amount: number,
    private readonly rate: ConversionRate,
  ) {}

  /** `amount` times `rate`. */
  static multiply(amount: number, rate: number): FxConversion {
    return new FxConversion(amount, new ConversionRate(rate, 1));
  }

  /** `amount` divided by `divisor` (an inverse rate, a row's own rate). */
  static divide(amount: number, divisor: number): FxConversion {
    return new FxConversion(amount, new ConversionRate(1, divisor));
  }

  /** Apply a market observation without losing the divisor of an inverse rate. */
  static fromRateResolution(
    amount: number,
    resolution: FxRateResolution,
  ): FxConversion | null {
    if (resolution.rate === null) return null;
    let rate = resolutionRates.get(resolution);
    if (!rate) {
      rate =
        resolution.direction === "inverse" && resolution.observedRate
          ? new ConversionRate(1, resolution.observedRate)
          : new ConversionRate(resolution.rate, 1);
      resolutionRates.set(resolution, rate);
    }
    return new FxConversion(amount, rate);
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
    return new FxConversion(amount, new ConversionRate(multiplier, divisor));
  }

  /** An amount already in the target currency: times one, exactly. */
  static identity(amount: number): FxConversion {
    return new FxConversion(amount, IDENTITY_RATE);
  }

  /** The converted amount as a double, for a caller that needs a number. */
  get value(): number {
    const { multiplier, divisor } = this.rate;
    if (divisor === 1) return this.amount * multiplier;
    if (multiplier === 1) return this.amount / divisor;
    return (this.amount * multiplier) / divisor;
  }

  /** False when a part has no finite decimal, or the divisor is zero. */
  get isFinite(): boolean {
    return (
      Number.isFinite(this.amount) &&
      Number.isFinite(this.rate.multiplier) &&
      Number.isFinite(this.rate.divisor) &&
      this.rate.divisor !== 0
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
    return this.isComputed(decimalOf(this.amount));
  }

  private isComputed(amount: Decimal): boolean {
    const { multiplier, divisor } = this.rate.parts;
    return (
      amount.scale > STORED_AMOUNT_PLACES ||
      multiplier.scale > STORED_RATE_PLACES ||
      divisor.scale > STORED_RATE_PLACES
    );
  }

  /**
   * The same rate applied to `amount`: a conversion of one unit
   * (`conversionAtDate(1, ...)`) read as a rate, applied to a subtotal without
   * collapsing its divisor into a double reciprocal.
   */
  withAmount(amount: number): FxConversion {
    return new FxConversion(amount, this.rate);
  }

  /** The same conversion of the negated amount. */
  negated(): FxConversion {
    return new FxConversion(-this.amount, this.rate);
  }

  /**
   * The converted amount as a whole count of `10^-scale` units: a product
   * exactly (rounded half away from zero only where it has more than `scale`
   * places), a quotient rounded once at `scale`. Finite conversions only.
   */
  unitsAt(scale: number): bigint {
    return this.unitsOf(decimalOf(this.amount), scale);
  }

  /**
   * `unitsAt(scale)` and `hasComputedParts` from one reading of the amount's
   * digits, for the accumulator, which asks both of every component.
   */
  componentAt(scale: number): { units: bigint; computed: boolean } {
    const amount = decimalOf(this.amount);
    return {
      units: this.unitsOf(amount, scale),
      computed: this.isComputed(amount),
    };
  }

  private unitsOf(a: Decimal, scale: number): bigint {
    const { multiplier: m, divisor: d } = this.rate.parts;
    if (a.digits === 0n || m.digits === 0n) return 0n;
    // (A / 10^as)(M / 10^ms) / (D / 10^ds) in units of 10^-scale is
    // A * M * 10^(ds + scale - as - ms) / D, the power on whichever side its
    // sign puts it.
    const shift = d.scale + scale - a.scale - m.scale;
    let numerator = m.digits === 1n ? a.digits : a.digits * m.digits;
    let denominator = d.digits;
    if (shift >= 0) numerator *= powerOfTen(shift);
    else denominator *= powerOfTen(-shift);
    if (denominator === 1n) return numerator;
    if (denominator < 0n) {
      numerator = -numerator;
      denominator = -denominator;
    }
    return divideHalfAway(numerator, denominator);
  }
}

/** Covers every shift a stored amount and rate need; beyond it, computed. */
const POWERS_OF_TEN: readonly bigint[] = Array.from(
  { length: 64 },
  (_, exponent) => 10n ** BigInt(exponent),
);

/** `10^exponent`; raising a `BigInt` per component is not free. */
function powerOfTen(exponent: number): bigint {
  return POWERS_OF_TEN[exponent] ?? 10n ** BigInt(exponent);
}

/**
 * The longest run of digits read through a `number`, which is cheaper than
 * parsing a `BigInt` from its string: any fifteen-digit integer is exact in a
 * double.
 */
const SAFE_DIGITS = 15;

function digitsOf(text: string): bigint {
  return text.length <= SAFE_DIGITS ? BigInt(Number(text)) : BigInt(text);
}

/** A finite double as the exact decimal its shortest string prints. */
export function decimalOf(value: number): Decimal {
  if (value === 0) return { digits: 0n, scale: 0 };
  // Both spellings carry the same shortest digits. The plain one is much the
  // cheaper to produce and read, and is what every ordinary amount prints as;
  // only a magnitude outside about 1e-6 to 1e21 prints an exponent.
  const magnitude = String(Math.abs(value));
  if (!magnitude.includes("e")) {
    const point = magnitude.indexOf(".");
    const digits =
      point < 0
        ? digitsOf(magnitude)
        : digitsOf(magnitude.slice(0, point) + magnitude.slice(point + 1));
    return {
      digits: value < 0 ? -digits : digits,
      scale: point < 0 ? 0 : magnitude.length - point - 1,
    };
  }
  const [mantissa, exponent] = magnitude.split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  let digits = BigInt(whole + fraction);
  let scale = fraction.length - Number(exponent);
  if (scale < 0) {
    digits *= powerOfTen(-scale);
    scale = 0;
  }
  return { digits: value < 0 ? -digits : digits, scale };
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
