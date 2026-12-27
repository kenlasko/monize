import { describe, it, expect } from 'vitest';
import { formatSplitRatio, storedSplitRatio, tradeQuantityText } from './split-ratio';

const plain = (value: number) => String(value);
const shares = (value: number) => (value === 1 ? '1 share' : `${value} shares`);

describe('storedSplitRatio', () => {
  it.each([2, 5, 10, 20, 0.5, 1.333])('keeps the positive ratio %s', (ratio) => {
    expect(storedSplitRatio(ratio)).toBe(ratio);
  });

  it('reads the decimal string the wire carries', () => {
    expect(storedSplitRatio('5.00000000')).toBe(5);
  });

  it.each([null, undefined, '', 0, -2, NaN, Infinity, 'abc'])('answers null for %s', (value) => {
    expect(storedSplitRatio(value)).toBeNull();
  });
});

describe('formatSplitRatio', () => {
  it.each([
    [2, '2:1'],
    [4, '4:1'],
    // Every one of these multiplies the holding, so every one is shown.
    [5, '5:1'],
    [7, '7:1'],
    [10, '10:1'],
    [20, '20:1'],
    [50, '50:1'],
    [0.5, '1:2'],
    [0.1, '1:10'],
    [0.05, '1:20'],
    [1.5, '3:2'],
    [1.25, '5:4'],
  ])('prints %s as %s', (ratio, text) => {
    expect(formatSplitRatio(ratio, plain)).toBe(text);
  });

  it('reads a third back out of the eight decimals the column keeps', () => {
    expect(formatSplitRatio('0.33333333', plain)).toBe('1:3');
    expect(formatSplitRatio('0.14285714', plain)).toBe('1:7');
  });

  it('falls back to a decimal when no small denominator fits', () => {
    expect(formatSplitRatio(1.333, plain)).toBe('1.333:1');
    expect(formatSplitRatio(0.42857143, plain)).toBe('1:2.3333');
  });

  it("writes both sides in the reader's number format", () => {
    const german = (value: number) => value.toLocaleString('de-DE');
    expect(formatSplitRatio(1.333, german)).toBe('1,333:1');
    expect(formatSplitRatio(1500, german)).toBe('1.500:1');
  });

  it('prints a dash only when there is no ratio', () => {
    expect(formatSplitRatio(null, plain)).toBe('-');
    expect(formatSplitRatio(undefined, plain)).toBe('-');
    expect(formatSplitRatio(0, plain)).toBe('-');
    expect(formatSplitRatio(-2, plain)).toBe('-');
  });
});

describe('tradeQuantityText', () => {
  it('prints the ratio of a split and the shares of anything else', () => {
    expect(tradeQuantityText('SPLIT', 5, plain)).toBe('5:1');
    expect(tradeQuantityText('BUY', 5, shares)).toBe('5 shares');
    expect(tradeQuantityText('SELL', '3.0000', shares)).toBe('3 shares');
  });

  it('prints zero shares, and a dash when nothing is stored', () => {
    expect(tradeQuantityText('BUY', 0, shares)).toBe('0 shares');
    expect(tradeQuantityText('DIVIDEND', null, shares)).toBe('-');
    expect(tradeQuantityText('SPLIT', null, shares)).toBe('-');
  });
});
