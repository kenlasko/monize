import { describe, it, expect } from 'vitest';
import type { Account } from '@/types/account';
import type { Institution } from '@/types/institution';
import {
  NO_INSTITUTION_GROUP_KEY,
  institutionGroupKey,
  institutionGroupLabel,
  normalizeAccountGroupBy,
  orderInstitutionGroupKeys,
  pruneCollapsedInstitutionGroups,
} from './account-grouping';

const account = (institutionId: string | null, institution: string | null = null) =>
  ({ institutionId, institution }) as Account;

describe('account-grouping', () => {
  it('normalizes a stored grouping, defaulting to type', () => {
    expect(normalizeAccountGroupBy('institution')).toBe('institution');
    expect(normalizeAccountGroupBy('type')).toBe('type');
    expect(normalizeAccountGroupBy('payee')).toBe('type');
    expect(normalizeAccountGroupBy(null)).toBe('type');
  });

  it('keys an account by its institution id, its legacy name, or none, never colliding with a type', () => {
    expect(institutionGroupKey(account('i1'))).toBe('institution:i1');
    expect(institutionGroupKey(account(null, 'Old Bank'))).toBe('institution:name:Old Bank');
    expect(institutionGroupKey(account(null))).toBe(NO_INSTITUTION_GROUP_KEY);
    expect(NO_INSTITUTION_GROUP_KEY.startsWith('institution:')).toBe(true);
  });

  it('labels an unresolvable institution apart from having none', () => {
    const byId = new Map<string, Institution>([['i1', { id: 'i1', name: 'Acme' } as Institution]]);
    const fallbacks = { none: 'None', unnamed: 'Unnamed' };
    expect(institutionGroupLabel(account('i1', 'Stale'), byId, fallbacks)).toBe('Acme');
    expect(institutionGroupLabel(account('i2', 'Owner Bank'), byId, fallbacks)).toBe('Owner Bank');
    expect(institutionGroupLabel(account('i2'), byId, fallbacks)).toBe('Unnamed');
    expect(institutionGroupLabel(account(null, 'Old Bank'), byId, fallbacks)).toBe('Old Bank');
    expect(institutionGroupLabel(account(null), byId, fallbacks)).toBe('None');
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

  it('prunes only institution keys no account forms, and nothing for an empty list', () => {
    const collapsed = ['CHEQUING', 'institution:i1', 'institution:gone', 'institution:name:Old'];
    expect(pruneCollapsedInstitutionGroups(collapsed, new Set(['institution:i1']))).toEqual([
      'CHEQUING',
      'institution:i1',
    ]);
    expect(pruneCollapsedInstitutionGroups(collapsed, new Set())).toEqual(collapsed);
  });
});
