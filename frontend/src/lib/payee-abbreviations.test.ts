import { describe, it, expect } from 'vitest';
import { formatAbbreviationList, parseAbbreviationList } from './payee-abbreviations';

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
