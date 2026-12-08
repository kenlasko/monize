import { describe, it, expect } from 'vitest';
import { Account } from '@/types/account';
import { accountBalanceBars } from './account-balance-bars';

function account(overrides: Partial<Account>): Account {
  return {
    id: 'a',
    accountType: 'CHEQUING',
    accountSubType: null,
    linkedAccountId: null,
    name: 'Account',
    currencyCode: 'AUD',
    currentBalance: 0,
    isClosed: false,
    ...overrides,
  } as Account;
}

const identity = (name: string) => name;
const balanceOf = (a: Account) => Number(a.currentBalance);
const sameCurrency = (amount: number) => amount;

describe('accountBalanceBars', () => {
  it('draws one bar per open account, largest first, leaving out closed and zero balances', () => {
    const bars = accountBalanceBars(
      [
        account({ id: 's', name: 'Savings', currentBalance: 5000 }),
        account({ id: 'c', name: 'Card', accountType: 'CREDIT_CARD', currentBalance: -250.5 }),
        account({ id: 'e', name: 'Empty', currentBalance: 0 }),
        account({ id: 'x', name: 'Closed', currentBalance: 900, isClosed: true }),
        account({ id: 'k', name: 'Cheque', currentBalance: 1200 }),
      ],
      identity,
      balanceOf,
      sameCurrency,
      'AUD',
    );
    expect(bars.map((b) => [b.accountId, b.balance])).toEqual([
      ['s', 5000],
      ['k', 1200],
      ['c', -250.5],
    ]);
  });

  it('converts each balance into the reporting currency and leaves out one with no rate', () => {
    const bars = accountBalanceBars(
      [
        account({ id: 'u', name: 'US', currencyCode: 'USD', currentBalance: 100 }),
        account({ id: 'j', name: 'Yen', currencyCode: 'JPY', currentBalance: 1000 }),
      ],
      identity,
      balanceOf,
      (amount, currency) => (currency === 'USD' ? amount * 1.5 : null),
      'AUD',
    );
    expect(bars).toHaveLength(1);
    expect(bars[0]).toMatchObject({ accountId: 'u', balance: 150 });
  });

  it('leaves out an account whose balance is unknown rather than drawing it as zero', () => {
    const bars = accountBalanceBars(
      [account({ id: 'b', name: 'Broker', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE' })],
      identity,
      () => null,
      sameCurrency,
      'AUD',
    );
    expect(bars).toEqual([]);
  });

  it('folds an investment pair into one bar under the brokerage id, summed exactly', () => {
    const bars = accountBalanceBars(
      [
        account({
          id: 'b',
          name: 'Shares - Brokerage',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_BROKERAGE',
          linkedAccountId: 'c',
          currentBalance: 0.1,
        }),
        account({
          id: 'c',
          name: 'Shares - Cash',
          accountType: 'INVESTMENT',
          accountSubType: 'INVESTMENT_CASH',
          linkedAccountId: 'b',
          currentBalance: 0.2,
        }),
      ],
      (name) => name.replace(/ - (Brokerage|Cash)$/, ''),
      balanceOf,
      sameCurrency,
      'AUD',
    );
    expect(bars).toEqual([
      expect.objectContaining({ accountId: 'b', accountName: 'Shares', balance: 0.3 }),
    ]);
  });

  it('leaves out a pair when either half is unknown', () => {
    const bars = accountBalanceBars(
      [
        account({ id: 'b', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', linkedAccountId: 'c' }),
        account({ id: 'c', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_CASH', linkedAccountId: 'b', currentBalance: 50 }),
      ],
      identity,
      (a) => (a.id === 'b' ? null : Number(a.currentBalance)),
      sameCurrency,
      'AUD',
    );
    expect(bars).toEqual([]);
  });
});
