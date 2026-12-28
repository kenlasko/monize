import { describe, it, expect } from 'vitest';
import { previewBasisAdjustment, rowBasisAdjustment, signedAmount } from './basis-adjustment';
import type { PositionBasisAt } from '@/types/investment';

/** The worked example of docs/specs/adjust-cost-basis.md: 1,000 units, 10,500 on record. */
const position = (over: Partial<PositionBasisAt> = {}): PositionBasisAt => ({
  quantity: 1000,
  costBasis: 10500,
  basisUnknownSince: null,
  currencyCode: 'CAD',
  ...over,
});

describe('previewBasisAdjustment', () => {
  it('turns the statement figure into the difference', () => {
    expect(previewBasisAdjustment(position(), { mode: 'target', target: 10000 })).toEqual({
      before: 10500, change: -500, after: 10000, problem: null,
    });
    expect(previewBasisAdjustment(position(), { mode: 'target', target: 10750.25 })).toEqual({
      before: 10500, change: 250.25, after: 10750.25, problem: null,
    });
  });

  it('applies a signed change either way', () => {
    expect(previewBasisAdjustment(position(), { mode: 'change', change: -500 })).toMatchObject({
      change: -500, after: 10000, problem: null,
    });
    expect(previewBasisAdjustment(position(), { mode: 'change', change: 500 })).toMatchObject({
      change: 500, after: 11000, problem: null,
    });
  });

  it('reads only the figure the mode names', () => {
    expect(
      previewBasisAdjustment(position(), { mode: 'target', target: 10000, change: 999 }),
    ).toMatchObject({ change: -500 });
    expect(
      previewBasisAdjustment(position(), { mode: 'change', target: 10000, change: 999 }),
    ).toMatchObject({ change: 999 });
  });

  it('takes a cost basis of zero as a figure, and nothing typed as nothing', () => {
    expect(previewBasisAdjustment(position(), { mode: 'target', target: 0 })).toEqual({
      before: 10500, change: -10500, after: 0, problem: null,
    });
    expect(previewBasisAdjustment(position(), { mode: 'target' })).toEqual({
      before: 10500, change: null, after: null, problem: null,
    });
    // A free position (issue #3190) has a known basis of zero, which can be raised.
    expect(
      previewBasisAdjustment(position({ costBasis: 0 }), { mode: 'target', target: 40 }),
    ).toMatchObject({ before: 0, change: 40, after: 40, problem: null });
  });

  it("reads a statement that agrees with the shown basis as no change, at the currency's own places", () => {
    const at = (costBasis: number, target: number, currencyCode = 'CAD') =>
      previewBasisAdjustment(position({ costBasis, currencyCode }), { mode: 'target', target });
    expect(at(333.3333, 333.33)).toMatchObject({ change: 0, problem: 'noChange' });
    expect(at(333.3333, 333.34)).toMatchObject({ change: 0.0067, problem: null });
    expect(at(1000.4, 1000, 'JPY')).toMatchObject({ change: 0, problem: 'noChange' });
    // A change that was typed is what the reader asked for.
    expect(
      previewBasisAdjustment(position({ costBasis: 333.3333 }), { mode: 'change', change: -0.0033 }),
    ).toMatchObject({ change: -0.0033, problem: null });
  });

  it('rounds the difference to the four decimals the server stores', () => {
    expect(
      previewBasisAdjustment(position({ costBasis: 333.33333333 }), { mode: 'target', target: 0 }),
    ).toMatchObject({ change: -333.3333, after: 0, problem: null });
  });

  it('says why an entry would be refused', () => {
    const stated = { mode: 'target' as const, target: 100 };
    expect(previewBasisAdjustment(position({ quantity: 0, costBasis: 0 }), stated).problem).toBe('noShares');
    expect(previewBasisAdjustment(position({ quantity: -5 }), stated).problem).toBe('shortPosition');
    expect(previewBasisAdjustment(position({ costBasis: null }), stated)).toEqual({
      before: null, change: null, after: null, problem: 'basisUnknown',
    });
    expect(
      previewBasisAdjustment(position(), { mode: 'target', target: 10500 }).problem,
    ).toBe('noChange');
    expect(
      previewBasisAdjustment(position(), { mode: 'change', change: -10500.01 }),
    ).toMatchObject({ after: null, problem: 'belowZero' });
  });

  it('keeps a typed change on a position whose basis is unknown', () => {
    expect(
      previewBasisAdjustment(position({ costBasis: null }), { mode: 'change', change: -5 }),
    ).toMatchObject({ before: null, change: -5, after: null });
  });
});

describe('rowBasisAdjustment', () => {
  it("is an adjustment's own change, read as a number", () => {
    expect(rowBasisAdjustment({ action: 'ADJUST_COST_BASIS', basisAdjustment: '-500.0000' as never })).toBe(-500);
    expect(rowBasisAdjustment({ action: 'ADJUST_COST_BASIS', basisAdjustment: null })).toBeNull();
  });

  it('is the option premium only on a stock row an exercise wrote', () => {
    expect(rowBasisAdjustment({ action: 'BUY', basisAdjustment: 350.65 }, true)).toBe(350.65);
    expect(rowBasisAdjustment({ action: 'BUY', basisAdjustment: null }, true)).toBeNull();
    expect(rowBasisAdjustment({ action: 'BUY' }, true)).toBeUndefined();
    expect(rowBasisAdjustment({ action: 'BUY', basisAdjustment: null })).toBeUndefined();
  });
});

describe('signedAmount', () => {
  it('writes the sign of an increase as well as a decrease', () => {
    const format = (n: number) => n.toFixed(2);
    expect(signedAmount(500, format)).toBe('+500.00');
    expect(signedAmount(-500, format)).toBe('-500.00');
    expect(signedAmount(0, format)).toBe('0.00');
  });
});
