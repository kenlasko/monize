import { describe, expect, it } from 'vitest';
import { sumConverted } from './currency-total';
import { FxConversion, decimalOf } from './fx-conversion';
import { pageSum } from './page-total';
import { conversionWithRateMap } from '@/hooks/useExchangeRates';

// INV-REPORT-005: the client folds a conversion from its amount and rate, as
// the server's FxAggregate does (backend/src/common/fx-conversion.spec.ts).
describe('FxConversion', () => {
  it('reads a double as the decimal it prints', () => {
    expect(decimalOf(1915209.2725)).toEqual({ digits: BigInt(19152092725), scale: 4 });
    expect(decimalOf(-0.0007)).toEqual({ digits: BigInt(-7), scale: 4 });
  });

  it('multiplies exactly and divides once', () => {
    expect(FxConversion.multiply(1915209.2725, 1.8886341581).unitsAt(14)).toBe(
      BigInt('361712965195335098225'),
    );
    expect(FxConversion.divide(2, 3).unitsAt(4)).toBe(BigInt(6667));
    expect(FxConversion.divide(-2, 3).unitsAt(4)).toBe(BigInt(-6667));
    expect(FxConversion.multiply(2.5, 1.2).negated().value).toBe(-3);
  });

  // 22,349,822.5976 over an inverse rate of 2.9432616628 is exactly
  // 7,593,556.11499999727..., under the midpoint; its double read .12.
  it('reads a quotient just under a midpoint down', () => {
    const exact = sumConverted(
      [FxConversion.divide(22349822.5976, 2.9432616628)],
      (c) => c.value,
      () => 'EUR',
      (_amount, _from, c) => c,
      2,
    );
    const doubles = sumConverted(
      [22349822.5976 / 2.9432616628],
      (v) => v,
      () => 'EUR',
      (v) => v,
      2,
    );
    expect(exact.value).toBe(7593556.11);
    expect(doubles.value).toBe(7593556.12);
  });

  it('reads a sum of products on a midpoint up, through pageSum', () => {
    const sum = pageSum(
      [
        FxConversion.multiply(1915209.2725, 1.8886341581),
        FxConversion.multiply(1915209.2725, 0.1113658419),
      ],
      2,
    );
    expect(sum.value).toBe(3830418.55);
    expect(sum.exact?.exactComponents).toBe(true);
  });

  it('reads a conversion of a computed double with the nudge, as the server does', () => {
    // A same-currency holding's quantity x price, wrapped as a conversion.
    const sum = sumConverted(
      [FxConversion.identity(41919.852249999996)],
      (c) => c.value,
      () => 'USD',
      (_amount, _from, c) => c,
      4,
    );
    expect(sum.value).toBe(41919.8523);
    expect(sum.exact?.exactComponents).toBe(false);
    expect(FxConversion.identity(41919.852249999996).hasComputedParts).toBe(true);
    expect(FxConversion.divide(22349822.5976, 2.9432616628).hasComputedParts).toBe(false);
  });

  it('rounds a quotient at the server accumulator\'s twenty places', () => {
    // FxAggregate folds a conversion at 10^-20; a two-place sum folded it at
    // 10^-18, so a quotient that close to a midpoint could read apart.
    const sum = pageSum([FxConversion.divide(2, 3)], 2);
    expect(sum.exact?.scale).toBe(20);
    expect(sum.exact?.units).toBe(BigInt('66666666666666666667'));
    expect(sum.value).toBe(0.67);
  });

  it('converts through a rate map exactly: direct multiplies, inverse divides', () => {
    const rates = new Map([['CAD->EUR', 2.9432616628]]);
    expect(conversionWithRateMap(10, 'USD', 'USD', rates)?.value).toBe(10);
    expect(conversionWithRateMap(22349822.5976, 'EUR', 'CAD', rates)?.unitsAt(2)).toBe(
      BigInt(759355611),
    );
    expect(conversionWithRateMap(10, 'GBP', 'CAD', rates)).toBeNull();
  });

  it('reads an eight-place midpoint at the same scale as the server', () => {
    const total = pageSum([FxConversion.divide(0.01, 2000000.00000001)], 8);
    expect(total.exact?.scale).toBe(20);
    expect(total.value).toBe(0.00000001);
  });
});
