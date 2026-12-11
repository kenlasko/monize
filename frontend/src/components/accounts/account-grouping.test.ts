import { describe, it, expect } from 'vitest';
import {
  NO_INSTITUTION_GROUP_KEY,
  institutionGroupKey,
  institutionIdOfGroupKey,
  normalizeAccountGroupBy,
  orderInstitutionGroupKeys,
} from './account-grouping';

describe('account-grouping', () => {
  it('normalizes a stored grouping, defaulting to type', () => {
    expect(normalizeAccountGroupBy('institution')).toBe('institution');
    expect(normalizeAccountGroupBy('type')).toBe('type');
    expect(normalizeAccountGroupBy('payee')).toBe('type');
    expect(normalizeAccountGroupBy(null)).toBe('type');
  });

  it('keys an account by a known institution, else the no-institution group', () => {
    const known = new Set(['i1']);
    expect(institutionGroupKey('i1', known)).toBe('institution:i1');
    expect(institutionGroupKey('i2', known)).toBe(NO_INSTITUTION_GROUP_KEY);
    expect(institutionGroupKey(null, known)).toBe(NO_INSTITUTION_GROUP_KEY);
    expect(institutionGroupKey(undefined, new Map([['i1', {}]]))).toBe(NO_INSTITUTION_GROUP_KEY);
  });

  it('reads the institution id back out of a key', () => {
    expect(institutionIdOfGroupKey('institution:i1')).toBe('i1');
    expect(institutionIdOfGroupKey(NO_INSTITUTION_GROUP_KEY)).toBeNull();
    expect(institutionIdOfGroupKey('CHEQUING')).toBeNull();
  });

  it('orders institutions by name, case-insensitively and numerically, with none last', () => {
    const names: Record<string, string> = {
      'institution:a': 'bank 10',
      'institution:b': 'Bank 9',
      'institution:c': 'Acme',
    };
    const keys = new Map([
      [NO_INSTITUTION_GROUP_KEY, 1],
      ['institution:a', 1],
      ['institution:b', 1],
      ['institution:c', 1],
    ]).keys();
    expect(orderInstitutionGroupKeys(keys, (k) => names[k] ?? '', 'en')).toEqual([
      'institution:c',
      'institution:b',
      'institution:a',
      NO_INSTITUTION_GROUP_KEY,
    ]);
    expect(orderInstitutionGroupKeys(['institution:c'], (k) => names[k], 'en')).toEqual(['institution:c']);
  });
});
