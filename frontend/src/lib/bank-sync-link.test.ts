import { describe, it, expect } from 'vitest';
import { listedBankAccounts, parseBankSyncLink, resolveBankSyncLink } from './bank-sync-link';
import type { BankSyncAccount, BankSyncConnection } from '@/types/bank-sync';

const NOW = Date.parse('2027-01-02T00:00:00.000Z');

const bankAccount = (id: string, over: Partial<BankSyncAccount> = {}): BankSyncAccount =>
  ({
    id,
    accountId: `monize-${id}`,
    needsPreview: false,
    waitingRowCount: 2,
    lastSyncStatus: 'succeeded',
    ...over,
  }) as BankSyncAccount;

const connection = (
  id: string,
  accounts: BankSyncAccount[],
  over: Partial<BankSyncConnection> = {},
): BankSyncConnection =>
  ({
    id,
    provider: 'simplefin',
    status: 'active',
    validUntil: null,
    accounts,
    ...over,
  }) as BankSyncConnection;

const asUsual = { provider: null, focus: null, list: null };

describe('parseBankSyncLink', () => {
  it.each(['review', 'reviewConnection', 'account', 'failedConnection'])('reads %s', (param) => {
    expect(parseBankSyncLink(new URLSearchParams(`${param}=x`))).toEqual({ param, id: 'x' });
  });

  it('reads nothing from the plain page, which older notifications open', () => {
    expect(parseBankSyncLink(new URLSearchParams(''))).toBeNull();
    expect(parseBankSyncLink(new URLSearchParams('review='))).toBeNull();
    expect(parseBankSyncLink(new URLSearchParams('utm=x'))).toBeNull();
  });
});

describe('resolveBankSyncLink', () => {
  const resolve = (param: 'review' | 'account', accounts: BankSyncAccount[], over = {}) =>
    resolveBankSyncLink({ param, id: 'b1' }, [connection('c1', accounts, over)], NOW);

  it("opens the review of the account, on its connection's provider", () => {
    expect(resolve('review', [bankAccount('b1')])).toEqual({
      provider: 'simplefin',
      focus: { bankAccountId: 'b1', review: true },
      list: null,
      notice: null,
    });
  });

  it.each([
    ['an unknown id, or another person\'s', [bankAccount('b9')], 'notFound'],
    ['an unlinked account', [bankAccount('b1', { accountId: null })], 'notFound'],
    ['an account with nothing left', [bankAccount('b1', { waitingRowCount: 0 })], 'nothingToReview'],
    ['a blocked account', [bankAccount('b1', { needsPreview: true })], 'nothingToReview'],
  ])('opens the page as usual for %s', (_name, accounts, notice) => {
    expect(resolve('review', accounts)).toEqual({ ...asUsual, notice });
  });

  it.each([
    ['an expired connection', { status: 'expired' }],
    ['a consent that has passed', { provider: 'enable_banking', validUntil: '2027-01-01T00:00:00.000Z' }],
  ])('shows the account without a review on %s, and says why', (_name, over) => {
    expect(resolve('review', [bankAccount('b1')], over)).toMatchObject({
      focus: { bankAccountId: 'b1', review: false },
      notice: 'inactive',
    });
  });

  it('brings a failed account into view and never reviews it, whatever waits', () => {
    expect(resolve('account', [bankAccount('b1', { lastSyncStatus: 'failed' })])).toEqual({
      provider: 'simplefin',
      focus: { bankAccountId: 'b1', review: false },
      list: null,
      notice: null,
    });
    // Synced again since: still shown, with nothing to say.
    expect(resolve('account', [bankAccount('b1')]).notice).toBeNull();
    expect(resolve('account', [])).toEqual({ ...asUsual, notice: 'notFound' });
  });

  it('lists the accounts of a connection that still need a decision or failed', () => {
    const accounts = [
      bankAccount('b1'),
      bankAccount('b2', { waitingRowCount: 0, lastSyncStatus: 'failed' }),
      bankAccount('b3', { accountId: null, lastSyncStatus: 'failed' }),
    ];
    const conn = connection('c1', accounts);
    expect(listedBankAccounts(conn, 'review').map((a) => a.id)).toEqual(['b1']);
    expect(listedBankAccounts(conn, 'failed').map((a) => a.id)).toEqual(['b2']);
    expect(resolveBankSyncLink({ param: 'reviewConnection', id: 'c1' }, [conn], NOW)).toEqual({
      provider: 'simplefin',
      focus: null,
      list: { connectionId: 'c1', kind: 'review' },
      notice: null,
    });
    expect(resolveBankSyncLink({ param: 'failedConnection', id: 'c1' }, [conn], NOW).list).toEqual({
      connectionId: 'c1',
      kind: 'failed',
    });
  });

  it.each([
    ['reviewConnection', 'c9', 'notFound'],
    ['reviewConnection', 'c1', 'nothingToReview'],
    ['failedConnection', 'c1', 'noFailure'],
  ] as const)('opens the page as usual for %s=%s', (param, id, notice) => {
    const conn = connection('c1', [bankAccount('b1', { waitingRowCount: 0 })]);
    expect(resolveBankSyncLink({ param, id }, [conn], NOW)).toEqual({ ...asUsual, notice });
  });
});
