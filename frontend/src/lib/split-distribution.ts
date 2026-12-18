import { fromMoneyUnits, toMoneyUnits } from '@/lib/format';

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TEN = BigInt(10);

/**
 * Divide `amount` across `weights.length` lines in proportion to `weights`
 * (each read as its absolute value), every share a whole number of the
 * currency's smallest displayed unit (`places`: 2 for EUR, 0 for JPY, a coin's
 * own places). Largest-remainder method, in exact integer units: each line
 * gets the floor of its exact share, and the units left over go one each to
 * the lines with the largest fractional parts (ties to the earlier line). So
 * every share is within one unit of its exact value, all shares carry the
 * sign of `amount`, and they sum to `amount` exactly.
 *
 * When every weight is zero the amount is divided evenly. A part of `amount`
 * finer than `places` (a total converted at four places) is added to the last
 * line at `moneyPlaces`, the currency's money precision, so the lines still
 * sum to the total at it.
 *
 * Issue #3118: rounding each share at the money precision showed -99.99 EUR as
 * -50.00 + -50.00 (-49.995 twice); rounding each share to cents and putting
 * the remainder on the last line drifted with more lines (-0.02 over four
 * lines came out -0.01, -0.01, -0.01, +0.01).
 */
export function allocateByWeight(
  amount: number,
  weights: readonly number[],
  places: number,
  moneyPlaces: number,
): number[] {
  const count = weights.length;
  if (count === 0) return [];
  const unitPlaces = Math.min(places, moneyPlaces);
  const scale = TEN ** BigInt(moneyPlaces - unitPlaces);

  const totalMoneyUnits = toMoneyUnits(amount, moneyPlaces);
  const totalUnits = toMoneyUnits(amount, unitPlaces);
  const residual = totalMoneyUnits - totalUnits * scale;
  const negative = totalUnits < ZERO;
  const absUnits = negative ? -totalUnits : totalUnits;

  const weightUnits = weights.map((w) => {
    const units = toMoneyUnits(Number.isFinite(w) ? Math.abs(w) : 0, moneyPlaces);
    return units < ZERO ? -units : units;
  });
  const weightTotal = weightUnits.reduce((sum, w) => sum + w, ZERO);
  const effective = weightTotal === ZERO ? weightUnits.map(() => ONE) : weightUnits;
  const divisor = weightTotal === ZERO ? BigInt(count) : weightTotal;

  const floors = effective.map((w) => (absUnits * w) / divisor);
  const remainders = effective.map((w) => (absUnits * w) % divisor);
  const leftover = Number(absUnits - floors.reduce((sum, f) => sum + f, ZERO));
  const extraLines = new Set(
    remainders
      .map((remainder, index) => ({ remainder, index }))
      .sort((a, b) =>
        a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
      )
      .slice(0, leftover)
      .map(({ index }) => index),
  );

  return floors.map((floor, index) => {
    const units = floor + (extraLines.has(index) ? ONE : ZERO);
    const signed = (negative ? -units : units) * scale;
    return fromMoneyUnits(index === count - 1 ? signed + residual : signed, moneyPlaces);
  });
}

/**
 * Divide `amount` evenly across `count` lines in whole units of `places`
 * (`allocateByWeight` with equal weights): the lines differ by at most one
 * unit, the earlier lines taking the extra ones, so -100.00 over three is
 * -33.34, -33.33, -33.33 and -99.99 over two is -50.00, -49.99.
 */
export function allocateEvenly(
  amount: number,
  count: number,
  places: number,
  moneyPlaces: number,
): number[] {
  return allocateByWeight(amount, Array.from({ length: Math.max(0, count) }, () => 1), places, moneyPlaces);
}
