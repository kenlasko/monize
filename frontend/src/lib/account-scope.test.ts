import { describe, expect, it } from 'vitest';
import type { Account } from '@/types/account';
import {
  NO_ACCOUNT_ID,
  accountIdsForFilters,
  accountMatchesFacets,
  registerAccounts,
} from './account-scope';

const account = (id: string, fields: Partial<Account> = {}) =>
  ({
    id,
    name: id,
    accountType: 'CHEQUING',
    accountSubType: null,
    isClosed: false,
    isTaxAdvantaged: false,
    institutionId: null,
    ...fields,
  }) as Account;

const ACCOUNTS = [
  account('everyday', { institutionId: 'north' }),
  account('rainy-day', { accountType: 'SAVINGS', institutionId: 'north', isTaxAdvantaged: true }),
  account('old-savings', { accountType: 'SAVINGS', institutionId: 'south', isClosed: true }),
  account('brokerage', { accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE' }),
];
const ANY = { accountIds: [], institutionIds: [], accountTypes: [], taxAdvantaged: '' as const };

describe('accountIdsForFilters', () => {
  it('covers every account a register can show, never a brokerage', () => {
    expect(accountIdsForFilters(ANY, '', ACCOUNTS)).toEqual(['everyday', 'rainy-day', 'old-savings']);
  });

  it('narrows by status, institution, type and tax treatment together', () => {
    expect(accountIdsForFilters(ANY, 'closed', ACCOUNTS)).toEqual(['old-savings']);
    expect(accountIdsForFilters({ ...ANY, institutionIds: ['north'] }, '', ACCOUNTS)).toEqual(['everyday', 'rainy-day']);
    expect(
      accountIdsForFilters({ ...ANY, institutionIds: ['north'], accountTypes: ['SAVINGS'] }, 'active', ACCOUNTS),
    ).toEqual(['rainy-day']);
    expect(accountIdsForFilters({ ...ANY, taxAdvantaged: 'yes' }, '', ACCOUNTS)).toEqual(['rainy-day']);
    expect(accountIdsForFilters({ ...ANY, taxAdvantaged: 'no' }, 'active', ACCOUNTS)).toEqual(['everyday']);
  });

  it('keeps ticked accounts whatever the rules say', () => {
    expect(accountIdsForFilters({ ...ANY, accountIds: ['old-savings'] }, 'active', ACCOUNTS)).toEqual(['old-savings']);
  });

  it('asks for no account when none matches, never for all of them', () => {
    expect(accountIdsForFilters({ ...ANY, institutionIds: ['gone'] }, '', ACCOUNTS)).toEqual([NO_ACCOUNT_ID]);
  });

  it('leaves the scope to the server only while nothing narrows accounts it does not know', () => {
    expect(accountIdsForFilters(ANY, '', [])).toBeUndefined();
    // No scope at all would list, export and bulk-change every account.
    expect(accountIdsForFilters({ ...ANY, taxAdvantaged: 'yes' }, '', [])).toEqual([NO_ACCOUNT_ID]);
    expect(accountIdsForFilters(ANY, 'closed', [])).toEqual([NO_ACCOUNT_ID]);
  });
});

describe('registerAccounts', () => {
  const half = (id: string, linkedAccountId: string | null, fields: Partial<Account>) =>
    account(id, { accountType: 'INVESTMENT', linkedAccountId, ...fields });
  const pair = (brokerage: Partial<Account>, cash: Partial<Account>) => [
    half('main', 'cash', { accountSubType: 'INVESTMENT_BROKERAGE', ...brokerage }),
    half('cash', 'main', { accountSubType: 'INVESTMENT_CASH', ...cash }),
  ];

  it("gives an investment account's cash half the star of the half the accounts list stars", () => {
    const starred = registerAccounts(
      pair({ isFavourite: true, favouriteSortOrder: 3 }, { isFavourite: false, favouriteSortOrder: 0 }),
    );
    expect(starred).toEqual([
      expect.objectContaining({ id: 'cash', isFavourite: true, favouriteSortOrder: 3 }),
    ]);
    // Both halves are starred when the account is created as a favourite; the
    // accounts list then takes the star off the main half alone.
    const [unstarred] = registerAccounts(pair({ isFavourite: false }, { isFavourite: true }));
    expect(unstarred.isFavourite).toBe(false);
  });

  it('leaves the star of an account that has no other half here', () => {
    const alone = half('cash', 'main', { accountSubType: 'INVESTMENT_CASH', isFavourite: true });
    expect(registerAccounts([alone, ACCOUNTS[0]])).toEqual([alone, ACCOUNTS[0]]);
  });
});

describe('accountMatchesFacets', () => {
  it('can leave one rule out, to count what each of its choices would show', () => {
    const facets = { status: 'active' as const, institutionIds: ['south'], accountTypes: [], taxAdvantaged: '' as const };
    expect(accountMatchesFacets(ACCOUNTS[2], facets)).toBe(false);
    expect(accountMatchesFacets(ACCOUNTS[2], facets, 'status')).toBe(true);
    expect(accountMatchesFacets(ACCOUNTS[0], facets, 'institutionIds')).toBe(true);
  });
});
