import { describe, expect, it } from 'vitest';
import { belowZeroForecast } from './forecast-below-zero';
import { buildForecast } from './forecast';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';

const TODAY = '2027-01-01';

const account = (id: string, over: Partial<Account> = {}) =>
  ({
    id,
    name: id,
    accountType: 'CHEQUING',
    accountSubType: null,
    currencyCode: 'CAD',
    currentBalance: 1000,
    isClosed: false,
    ...over,
  }) as Account;

const bill = (id: string, nextDueDate: string, amount: number, over: Partial<ScheduledTransaction> = {}) =>
  ({
    id,
    name: id,
    accountId: 'main',
    amount,
    currencyCode: 'CAD',
    frequency: 'ONCE',
    nextDueDate,
    isActive: true,
    isTransfer: false,
    transferAccountId: null,
    isSplit: false,
    splits: [],
    endDate: null,
    occurrencesRemaining: null,
    nextOverride: null,
    ...over,
  }) as ScheduledTransaction;

const run = (accounts: Account[], bills: ScheduledTransaction[]) =>
  belowZeroForecast(accounts, bills, 'month', [], TODAY);

describe('belowZeroForecast', () => {
  it('counts on nothing from a closed account, whose transfer cannot post', () => {
    const closed = account('old', { accountType: 'SAVINGS', isClosed: true });
    const bills = [
      bill('topup', '2027-01-03', -500, { accountId: 'old', isTransfer: true, transferAccountId: 'main', account: closed }),
      bill('rent', '2027-01-05', -1200),
    ];
    // Known from the page's accounts, or only from the schedule itself.
    for (const accounts of [[account('main'), closed], [account('main')]]) {
      expect(run(accounts, bills).below).toEqual([expect.objectContaining({ accountId: 'main', balance: -200 })]);
    }
  });

  it('names the first day and the lowest one, though the total never falls below zero', () => {
    const accounts = [account('main'), account('savings', { accountType: 'SAVINGS', currentBalance: 9000 })];
    const bills = [bill('rent', '2027-01-05', -1200), bill('car', '2027-01-20', -300), bill('pay', '2027-01-25', 2000)];
    expect(run(accounts, bills)).toEqual({
      below: [
        {
          accountId: 'main',
          name: 'main',
          currencyCode: 'CAD',
          alreadyBelow: false,
          date: '2027-01-05',
          balance: -200,
          lowestDate: '2027-01-20',
          lowestBalance: -500,
        },
      ],
      unchecked: [],
    });
    const total = buildForecast(accounts, bills, 'month', 'all', [], undefined, TODAY).points;
    expect(Math.min(...total.map((p) => p.balance))).toBeGreaterThan(0);
  });

  it('says nothing of an account that ends the day at exactly zero, or of a card', () => {
    expect(run([account('main'), account('card', { accountType: 'CREDIT_CARD', currentBalance: -800 })], [bill('rent', '2027-01-05', -1000)])).toEqual({ below: [], unchecked: [] });
  });

  it('tells an account already below zero from one a bill due today takes there', () => {
    const [low, due] = run(
      [account('low', { currentBalance: -10 }), account('main', { currentBalance: 5 })],
      [bill('rent', TODAY, -100)],
    ).below;
    expect(low).toMatchObject({ accountId: 'low', alreadyBelow: true, date: TODAY, lowestDate: TODAY });
    expect(due).toMatchObject({ accountId: 'main', alreadyBelow: false, date: TODAY, balance: -95 });
  });

  it('states what an overdrawn account holds now, and what is due today as a fall from it', () => {
    const [found] = run([account('main', { currentBalance: -50 })], [bill('rent', TODAY, -100)]).below;
    expect(found).toMatchObject({ alreadyBelow: true, balance: -50, lowestDate: TODAY, lowestBalance: -150 });
  });

  it('is silent when pay due today lifts the account back above zero', () => {
    expect(run([account('main', { currentBalance: -10 })], [bill('pay', TODAY, 100)]).below).toEqual([]);
  });

  it('checks each account in its own currency, so one with no display rate is still named', () => {
    const [found] = run([account('main', { currencyCode: 'EUR' })], [bill('rent', '2027-01-05', -1500, { currencyCode: 'EUR' })]).below;
    expect(found).toMatchObject({ currencyCode: 'EUR', balance: -500 });
  });

  it('names an account whose payment has no known amount as unchecked, never as fine', () => {
    const transfer = bill('from-usd', '2027-01-05', -100, {
      accountId: 'usd', currencyCode: 'USD', isTransfer: true, transferAccountId: 'main',
    });
    const result = run([account('main'), account('usd', { currencyCode: 'USD', accountType: 'INVESTMENT' })], [transfer]);
    expect(result).toEqual({ below: [], unchecked: [{ accountId: 'main', name: 'main', causes: ['from-usd'] }] });
  });
});
