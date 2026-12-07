import { ExactDecimal } from "./exact-decimal";

/** Decimals a root is truncated at: far below a cent of any amount the engine rounds. */
export const ROOT_DECIMALS = 30;

/** `floor(value ^ (1 / degree))` of a non-negative integer, by Newton's method from above. */
export function integerRoot(value: bigint, degree: bigint): bigint {
  if (value < 0n || degree < 1n) {
    throw new RangeError(
      "integerRoot: a non-negative value and a degree of at least 1",
    );
  }
  if (value < 2n || degree === 1n) return value;
  const bits = BigInt(value.toString(2).length);
  // 2 ^ ceil(bits / degree) is at least the root, so the iteration only descends.
  let x = 1n << ((bits + degree - 1n) / degree);
  for (;;) {
    const next = ((degree - 1n) * x + value / x ** (degree - 1n)) / degree;
    if (next >= x) return x;
    x = next;
  }
}

/**
 * `base ^ (numerator / denominator)` for a positive base and whole, non-negative
 * exponent parts. Exact when the exponent is whole; otherwise `base ^ numerator`
 * is exact and its root is truncated at `ROOT_DECIMALS` decimals, the one
 * approximation of the engine (`docs/specs/us-savings-bonds.md` 3.2).
 */
export function fractionalPower(
  base: ExactDecimal,
  numerator: number,
  denominator: number,
): ExactDecimal {
  if (
    !Number.isSafeInteger(numerator) ||
    !Number.isSafeInteger(denominator) ||
    numerator < 0 ||
    denominator < 1
  ) {
    throw new RangeError(
      `fractionalPower: invalid exponent ${numerator}/${denominator}`,
    );
  }
  if (base.numerator <= 0n) {
    throw new RangeError("fractionalPower: the base must be positive");
  }
  const power = (exponent: number): ExactDecimal =>
    ExactDecimal.of(
      base.numerator ** BigInt(exponent),
      base.denominator ** BigInt(exponent),
    );
  if (numerator % denominator === 0) return power(numerator / denominator);
  const whole = power(numerator);
  const degree = BigInt(denominator);
  const scale = 10n ** BigInt(ROOT_DECIMALS);
  return ExactDecimal.of(
    integerRoot(
      (whole.numerator * scale ** degree) / whole.denominator,
      degree,
    ),
    scale,
  );
}
