import { describe, it, expect } from 'vitest';
import type { Account } from '@/types/account';
import type { LogicalAccount } from '@/lib/logical-accounts';
import {
  accountListGroupKey,
  groupAccountList,
  institutionKeyOfGroup,
  parseAccountListGroupBy,
} from './account-list-grouping';

function entry(id: string, overrides: Partial<Account> = {}): LogicalAccount {
  const primary = {
    id,
    accountType: 'CHEQUING',
    managedPurpose: null,
    institution: null,
    institutionId: null,
    ...overrides,
  } as unknown as Account;
  return { id, primary, displayName: id } as unknown as LogicalAccount;
}

const ids = (groups: { accounts: LogicalAccount[] }[]) =>
  groups.map((g) => g.accounts.map((a) => a.id));

describe('parseAccountListGroupBy', () => {
  it('keeps a known choice and falls back to institution for anything else', () => {
    expect(parseAccountListGroupBy('institution')).toBe('institution');
    expect(parseAccountListGroupBy('type')).toBe('type');
    expect(parseAccountListGroupBy('bogus')).toBe('institution');
    expect(parseAccountListGroupBy(null)).toBe('institution');
  });
});

describe('accountListGroupKey', () => {
  it('files a shared settlement account under its own type group', () => {
    expect(
      accountListGroupKey(entry('a', { managedPurpose: 'SHARED_SETTLEMENT' } as Partial<Account>), 'type'),
    ).toBe('SHARED_SETTLEMENT');
  });

  it('keys an institution group apart from any type group', () => {
    const key = accountListGroupKey(entry('a', { institution: 'LOAN' }), 'institution');
    expect(key).not.toBe('LOAN');
    expect(institutionKeyOfGroup(key)).toBe('name:LOAN');
    expect(institutionKeyOfGroup('LOAN')).toBeNull();
  });
});

describe('groupAccountList', () => {
  it('orders type groups assets first and keeps the order within a group', () => {
    const groups = groupAccountList(
      [
        entry('loan', { accountType: 'LOAN' }),
        entry('cheq-b'),
        entry('sav', { accountType: 'SAVINGS' }),
        entry('cheq-a'),
      ],
      'type',
      (k) => k,
    );
    expect(groups.map((g) => g.key)).toEqual(['CHEQUING', 'SAVINGS', 'LOAN']);
    expect(ids(groups)).toEqual([['cheq-b', 'cheq-a'], ['sav'], ['loan']]);
  });

  it('orders institution groups by name with the unfiled accounts last', () => {
    const labels: Record<string, string> = {
      'institution:id-westpac': 'Westpac',
      'institution:id-anz': 'ANZ',
      'institution:name:Bendigo Bank': 'Bendigo Bank',
    };
    const groups = groupAccountList(
      [
        entry('none-1'),
        entry('w', { institutionId: 'id-westpac' }),
        entry('legacy', { institution: 'Bendigo Bank' }),
        entry('a', { institutionId: 'id-anz' }),
        entry('w2', { institutionId: 'id-westpac', accountType: 'CREDIT_CARD' }),
      ],
      'institution',
      (k) => labels[k] ?? 'No institution',
    );
    expect(groups.map((g) => g.key)).toEqual([
      'institution:id-anz',
      'institution:name:Bendigo Bank',
      'institution:id-westpac',
      'institution:__none__',
    ]);
    expect(ids(groups)).toEqual([['a'], ['legacy'], ['w', 'w2'], ['none-1']]);
  });

  it('files an account with a structured institution by its record, not its legacy name', () => {
    const groups = groupAccountList(
      [
        entry('x', { institutionId: 'id-1', institution: 'Old Name' }),
        entry('y', { institutionId: 'id-1' }),
      ],
      'institution',
      () => 'Bank',
    );
    expect(ids(groups)).toEqual([['x', 'y']]);
  });
});
