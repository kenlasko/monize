import { describe, expect, it } from 'vitest';
import {
  SPLIT_FIXED,
  SPLIT_PERCENT,
  fixedEntryDecimals,
  isTypedSplitAmount,
  splitAmountFromApi,
  splitAmountToApi,
  splitPercentagesFit,
} from './rule-split-amount';

describe('splitAmountFromApi / splitAmountToApi', () => {
  it('reads a fixed amount and a percentage into a choice and a number', () => {
    expect(splitAmountFromApi('120.5')).toEqual({ amount: SPLIT_FIXED, amountValue: 120.5 });
    expect(splitAmountFromApi('100')).toEqual({ amount: SPLIT_FIXED, amountValue: 100 });
    expect(splitAmountFromApi('25%')).toEqual({ amount: SPLIT_PERCENT, amountValue: 25 });
    expect(splitAmountFromApi('33.33%')).toEqual({ amount: SPLIT_PERCENT, amountValue: 33.33 });
  });

  it('keeps a capture, the rest and an unknown shape as they are', () => {
    for (const stored of ['{principal}', 'rest', '', '12,00', '1.125%']) {
      expect(splitAmountFromApi(stored)).toEqual({ amount: stored, amountValue: null });
    }
  });

  it('writes the stored form the server reads, without an exponent or trailing zeros', () => {
    expect(splitAmountToApi({ amount: SPLIT_FIXED, amountValue: 120.5 })).toBe('120.5');
    expect(splitAmountToApi({ amount: SPLIT_FIXED, amountValue: 100 })).toBe('100');
    expect(splitAmountToApi({ amount: SPLIT_FIXED, amountValue: 0.00000001 })).toBe('0.00000001');
    expect(splitAmountToApi({ amount: SPLIT_PERCENT, amountValue: 25 })).toBe('25%');
    expect(splitAmountToApi({ amount: SPLIT_PERCENT, amountValue: 33.33 })).toBe('33.33%');
    expect(splitAmountToApi({ amount: SPLIT_FIXED, amountValue: null })).toBe('');
    expect(splitAmountToApi({ amount: SPLIT_PERCENT, amountValue: null })).toBe('');
    expect(splitAmountToApi({ amount: '{principal}', amountValue: null })).toBe('{principal}');
  });

  it('round-trips what it reads', () => {
    for (const stored of ['120.5', '100', '0.00002501', '25%', '12.5%', '{x}', 'rest']) {
      expect(splitAmountToApi(splitAmountFromApi(stored))).toBe(stored);
    }
  });
});

describe('isTypedSplitAmount', () => {
  it('is true for the two choices a number is typed for', () => {
    expect(isTypedSplitAmount(SPLIT_FIXED)).toBe(true);
    expect(isTypedSplitAmount(SPLIT_PERCENT)).toBe(true);
    expect(isTypedSplitAmount('rest')).toBe(false);
    expect(isTypedSplitAmount('{principal}')).toBe(false);
  });
});

describe('fixedEntryDecimals', () => {
  it('is two, or the places a stored amount has beyond two', () => {
    expect(fixedEntryDecimals(null)).toBe(2);
    expect(fixedEntryDecimals(100)).toBe(2);
    expect(fixedEntryDecimals(120.5)).toBe(2);
    expect(fixedEntryDecimals(0.00002501)).toBe(8);
  });
});

describe('splitPercentagesFit', () => {
  const fixed = (amountValue: number | null) => ({ amount: SPLIT_FIXED, amountValue });
  const percent = (amountValue: number | null) => ({ amount: SPLIT_PERCENT, amountValue });
  const rest = { amount: 'rest', amountValue: null };

  it('accepts parts without a percentage', () => {
    expect(splitPercentagesFit([fixed(100), rest])).toBe(true);
  });

  it('accepts percentages alone only when they add up to exactly 100', () => {
    expect(splitPercentagesFit([percent(33.33), percent(33.33), percent(33.34)])).toBe(true);
    expect(splitPercentagesFit([percent(60), percent(25)])).toBe(false);
    expect(splitPercentagesFit([percent(60), percent(50)])).toBe(false);
  });

  it('accepts percentages under 100 beside a rest part', () => {
    expect(splitPercentagesFit([percent(60), percent(25), rest])).toBe(true);
    expect(splitPercentagesFit([fixed(10), percent(25), rest])).toBe(true);
    expect(splitPercentagesFit([percent(60), percent(40), rest])).toBe(false);
    expect(splitPercentagesFit([percent(50), fixed(10)])).toBe(false);
  });

  it('leaves a percentage still to be entered to its own error', () => {
    expect(splitPercentagesFit([percent(60), percent(null)])).toBe(true);
  });

  it('leaves a part whose amount is still to be chosen out, as the server does', () => {
    const blank = { amount: '', amountValue: null };
    expect(splitPercentagesFit([percent(50), percent(50), blank])).toBe(true);
    expect(splitPercentagesFit([percent(50), percent(40), blank])).toBe(false);
  });
});
