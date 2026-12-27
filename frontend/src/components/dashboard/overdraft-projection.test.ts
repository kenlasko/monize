import { describe, it, expect } from 'vitest';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import { alwaysListedIds, projectOverdrafts } from './overdraft-projection';

const TODAY = new Date(2026, 11, 27);

const account = (id: string, currentBalance: number, over: Partial<Account> = {}) =>
  ({
    id,
    name: `Account ${id}`,
    accountType: 'CHEQUING',
    currencyCode: 'CAD',
    currentBalance,
    futureTransactionsSum: 0,
    ...over,
  }) as Account;

const schedule = (id: string, accountId: string, amount: number, nextDueDate: string, over: object = {}) =>
  ({
    id,
    name: id,
    accountId,
    settlementAccountId: accountId,
    amount,
    currencyCode: 'CAD',
    effectiveAmount: amount,
    effectiveCurrencyCode: 'CAD',
    nextDueDate,
    isActive: true,
    autoPost: true,
    ...over,
  }) as unknown as ScheduledTransaction;

const project = (schedules: ScheduledTransaction[], accounts: Account[]) =>
  projectOverdrafts(schedules, new Map(accounts.map((a) => [a.id, a])), TODAY);

describe('projectOverdrafts', () => {
  it('names the account and the balance the occurrence leaves there', () => {
    const mortgage = schedule('mortgage', 'chq', -2100, '2027-01-01', { reminderDaysBefore: 3 });
    expect(project([mortgage], [account('chq', 0.9)]).get('mortgage')).toEqual([
      { accountId: 'chq', name: 'Account chq', currencyCode: 'CAD', balance: -2099.1 },
    ]);
  });

  it('carries the balance from one bill to the next, in date order', () => {
    const rent = schedule('rent', 'chq', -80, '2026-12-30');
    const gym = schedule('gym', 'chq', -50, '2027-01-04');
    const phone = schedule('phone', 'chq', -25, '2027-01-08');
    const overdrafts = project([phone, gym, rent], [account('chq', 100)]);
    expect([...overdrafts.keys()]).toEqual(['gym', 'phone']);
    expect(overdrafts.get('gym')?.[0].balance).toBe(-30);
    expect(overdrafts.get('phone')?.[0].balance).toBe(-55);
  });

  it('says nothing of an account that ends at exactly zero, or of a credit card', () => {
    const bill = schedule('bill', 'chq', -100, '2026-12-30');
    const card = schedule('card', 'visa', -100, '2026-12-30');
    expect(
      project([bill, card], [account('chq', 100), account('visa', -400, { accountType: 'CREDIT_CARD' })]).size,
    ).toBe(0);
  });

  it('names each account a split schedule overdraws', () => {
    // 60 out of chequing, and a line that pulls 90 out of savings.
    const split = schedule('split', 'chq', -60, '2026-12-30', {
      isSplit: true,
      splits: [{ amount: 90, transferAccountId: 'sav' }],
    });
    const overdrafts = project([split], [account('chq', 50), account('sav', 40, { accountType: 'SAVINGS' })]);
    expect(overdrafts.get('split')?.map((o) => [o.accountId, o.balance])).toEqual([
      ['sav', -50],
      ['chq', -10],
    ]);
  });

  it('has nothing to project without an active schedule', () => {
    expect(project([], [account('chq', -5)]).size).toBe(0);
    expect(project([schedule('old', 'chq', -5, '2026-12-30', { isActive: false })], [account('chq', 0)]).size).toBe(0);
  });
});

describe('alwaysListedIds', () => {
  const ids = (nextDueDate: string) => {
    const bills = [schedule('bill', 'chq', -100, nextDueDate)];
    return [...alwaysListedIds(bills, project(bills, [account('chq', 0)]), TODAY)];
  };

  it('takes an overdraft up to a month ahead, and one already overdue', () => {
    expect(ids('2026-12-20')).toEqual(['bill']);
    expect(ids('2027-01-27')).toEqual(['bill']);
    expect(ids('2027-01-28')).toEqual([]);
  });

  it('reads the date an override moved the occurrence to', () => {
    const bills = [
      schedule('bill', 'chq', -100, '2027-01-20', {
        nextOverride: { originalDate: '2027-01-20', overrideDate: '2027-02-20' },
      }),
    ];
    expect(alwaysListedIds(bills, project(bills, [account('chq', 0)]), TODAY).size).toBe(0);
  });
});
