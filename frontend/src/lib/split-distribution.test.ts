import { describe, it, expect } from 'vitest';
import { allocateByWeight, allocateEvenly } from './split-distribution';
import { sumMoney } from './format';

const spread = (amounts: number[]) => Math.max(...amounts) - Math.min(...amounts);

describe('allocateEvenly', () => {
  it.each([
    ['-99.99 over 2 (#3118)', -99.99, 2, [-50, -49.99]],
    ['-100 over 3', -100, 3, [-33.34, -33.33, -33.33]],
    ['-0.10 over 4', -0.1, 4, [-0.03, -0.03, -0.02, -0.02]],
    ['-1.00 over 6', -1, 6, [-0.17, -0.17, -0.17, -0.17, -0.16, -0.16]],
    ['-0.02 over 4, no line of the opposite sign', -0.02, 4, [-0.01, -0.01, 0, 0]],
    ['+100 over 3', 100, 3, [33.34, 33.33, 33.33]],
  ])('divides %s in cents, within a cent of each other', (_label, amount, count, expected) => {
    const shares = allocateEvenly(amount, count, 2, 4);
    expect(shares).toEqual(expected);
    expect(sumMoney(shares, 4)).toBe(amount);
    expect(spread(shares)).toBeLessThanOrEqual(0.01 + 1e-9);
  });

  it('divides -1000 JPY over 6 in whole yen, within a yen of each other', () => {
    const shares = allocateEvenly(-1000, 6, 0, 4);
    expect(shares).toEqual([-167, -167, -167, -167, -166, -166]);
    expect(sumMoney(shares, 4)).toBe(-1000);
  });

  it('divides a coin total at its eight places', () => {
    expect(allocateEvenly(-0.0000001, 3, 8, 8)).toEqual([-0.00000004, -0.00000003, -0.00000003]);
  });

  it('puts a part of the total finer than the displayed places on the last line', () => {
    // A converted total of -99.9875 EUR: -99.99 in cents shares, and the
    // +0.0025 the cents rounding added taken back on the last line.
    const shares = allocateEvenly(-99.9875, 2, 2, 4);
    expect(shares).toEqual([-50, -49.9875]);
    expect(sumMoney(shares, 4)).toBe(-99.9875);
  });

  it('answers nothing for no lines and the whole amount for one', () => {
    expect(allocateEvenly(-10, 0, 2, 4)).toEqual([]);
    expect(allocateEvenly(-10.01, 1, 2, 4)).toEqual([-10.01]);
  });

  it('keeps an amount past 2^53 money units exact', () => {
    const shares = allocateEvenly(21000000.00000001, 2, 8, 8);
    expect(shares).toEqual([10500000.00000001, 10500000]);
  });
});

describe('allocateByWeight', () => {
  it('gives the leftover units to the largest fractional parts', () => {
    // -97 split 1:2 is -32.333... and -64.666...: the leftover cent goes to the second.
    expect(allocateByWeight(-97, [-1, -2], 2, 4)).toEqual([-32.33, -64.67]);
  });

  it('reads weights by their absolute value', () => {
    expect(allocateByWeight(-20, [-60, 20], 2, 4)).toEqual([-15, -5]);
  });

  it('divides evenly when every weight is zero', () => {
    expect(allocateByWeight(-99.99, [0, 0], 2, 4)).toEqual([-50, -49.99]);
  });

  it('never gives a zero-weight line an extra unit', () => {
    const shares = allocateByWeight(-0.05, [1, 0, 1, 1], 2, 4);
    expect(shares[1]).toBe(0);
    expect(sumMoney(shares, 4)).toBe(-0.05);
  });

  it('keeps every share within one unit of its exact value and of one sign', () => {
    const weights = [3, 7, 11, 13, 17, 19];
    const weightTotal = weights.reduce((a, b) => a + b, 0);
    const shares = allocateByWeight(-1000, weights, 0, 4);
    expect(sumMoney(shares, 4)).toBe(-1000);
    shares.forEach((share, i) => {
      expect(share).toBeLessThanOrEqual(0);
      expect(Math.abs(share - (-1000 * weights[i]) / weightTotal)).toBeLessThan(1);
    });
  });
});
