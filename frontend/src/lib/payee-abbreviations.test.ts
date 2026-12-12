import { describe, it, expect } from 'vitest';
import {
  formatAbbreviationList,
  isPayeeAbbreviationTaken,
  parseAbbreviationList,
  refusalMessage,
} from './payee-abbreviations';

describe('parseAbbreviationList', () => {
  it('splits on commas, trims, and drops blanks and case-insensitive repeats', () => {
    expect(parseAbbreviationList(' hd, Depot ,, HD ')).toEqual(['hd', 'Depot']);
  });

  it('reads an empty or missing field as no abbreviations', () => {
    expect(parseAbbreviationList('')).toEqual([]);
    expect(parseAbbreviationList(undefined)).toEqual([]);
  });
});

describe('formatAbbreviationList', () => {
  it('joins a stored list for the field, and shows nothing for none', () => {
    expect(formatAbbreviationList(['hd', 'depot'])).toBe('hd, depot');
    expect(formatAbbreviationList(undefined)).toBe('');
  });
});

describe('isPayeeAbbreviationTaken', () => {
  it('matches the refusal on its error code, not its translated message', () => {
    const refusal = { response: { data: { errorCode: 'PAYEE_ABBREVIATION_TAKEN', message: 'x' } } };
    expect(isPayeeAbbreviationTaken(refusal)).toBe(true);
    expect(refusalMessage(refusal)).toBe('x');
    expect(isPayeeAbbreviationTaken({ response: { data: { errorCode: 'OTHER' } } })).toBe(false);
    expect(isPayeeAbbreviationTaken(new Error('x'))).toBe(false);
    expect(refusalMessage(new Error('x'))).toBeUndefined();
  });
});
