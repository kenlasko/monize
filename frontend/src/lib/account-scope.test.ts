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
  it("shows an investment account as its cash half, with the pair's star", () => {
    const half = (id: string, linkedAccountId: string, fields: Partial<Account>) =>
      account(id, { accountType: 'INVESTMENT', linkedAccountId, ...fields });
    const shown = registerAccounts([
      half('main', 'cash', { accountSubType: 'INVESTMENT_BROKERAGE', isFavourite: true, favouriteSortOrder: 3 }),
      half('cash', 'main', { accountSubType: 'INVESTMENT_CASH', isFavourite: false, favouriteSortOrder: 0 }),
    ]);
    expect(shown).toEqual([expect.objectContaining({ id: 'cash', isFavourite: true, favouriteSortOrder: 3 })]);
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
