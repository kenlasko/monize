import { describe, it, expect } from 'vitest';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import type { FutureTransaction } from '@/lib/forecast';
import { alwaysListedIds, firstToOverdraw, projectOverdrafts } from './overdraft-projection';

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

/** A transaction already entered for a later day. */
const entered = (accountId: string, amount: number, date: string): FutureTransaction => ({
  id: `${accountId}-${date}`,
  accountId,
  name: '',
  amount,
  date,
});

const projection = (schedules: ScheduledTransaction[], accounts: Account[], rows: FutureTransaction[] | null = []) =>
  projectOverdrafts(schedules, new Map(accounts.map((a) => [a.id, a])), TODAY, rows);
const project = (schedules: ScheduledTransaction[], accounts: Account[], rows: FutureTransaction[] = []) =>
  projection(schedules, accounts, rows).overdrafts;

describe('projectOverdrafts', () => {
  it('names the account and the balance the occurrence leaves there', () => {
    const mortgage = schedule('mortgage', 'chq', -2100, '2027-01-01', { reminderDaysBefore: 3 });
    expect(project([mortgage], [account('chq', 0.9)]).get('mortgage')).toEqual([
      { accountId: 'chq', name: 'Account chq', currencyCode: 'CAD', balance: -2099.1 },
    ]);
  });

  it('counts on nothing from a closed account, whose transfer cannot post', () => {
    const closed = account('old', 900, { isClosed: true });
    const topUp = schedule('topup', 'old', -500, '2026-12-30', {
      isTransfer: true,
      transferAccountId: 'chq',
      account: closed,
    });
    const bill = schedule('bill', 'chq', -400, '2027-01-02');
    const from = (source: Account) =>
      project([{ ...topUp, account: source } as ScheduledTransaction, bill], [account('chq', 100), source]).get('bill');
    expect(from(closed)).toEqual([expect.objectContaining({ accountId: 'chq', balance: -300 })]);
    expect(from({ ...closed, isClosed: false })).toBeUndefined();
  });

  it('counts a paycheque at what its yearly deduction maximums leave of it', () => {
    const cpp = {
      ruleId: 'r', categoryId: 'cpp', categoryName: 'CPP', currencyCode: 'CAD', yearlyMaximum: 1000, paidToDate: 1000, remaining: 0,
      expectedPerPaycheque: 650, expectedSource: 'entered', resetDate: '2026-01-01', periodStart: '2026-01-01', periodEnd: '2026-12-31', nextResetOn: '2027-01-01',
    };
    // The line was zeroed at the 2026 maximum: each January paycheque takes 650
    // again, up to the 1000, so the second one 350.
    const pay = schedule('pay', 'chq', 5000, '2027-01-04', {
      frequency: 'WEEKLY', isSplit: true, splits: [{ id: 'l', categoryId: 'cpp', transferAccountId: null, amount: 0 }],
      payrollDeductions: [cpp], nextOccurrenceAmount: 4350,
    });
    const rent = schedule('rent', 'chq', -4600, '2027-01-05');
    const tax = schedule('tax', 'chq', -4650, '2027-01-12');
    const result = project([pay, rent, tax], [account('chq', 0)]);
    expect(result.get('rent')).toEqual([expect.objectContaining({ balance: -250 })]);
    // -250 + 4650 - 4650
    expect(result.get('tax')).toEqual([expect.objectContaining({ balance: -250 })]);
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

  it('never blames money coming in, or a reminder of nothing, for an account already below zero', () => {
    const pay = schedule('pay', 'chq', 200, '2027-01-10');
    const reminder = schedule('reminder', 'chq', 0, '2027-01-11');
    const bill = schedule('bill', 'chq', -50, '2027-01-12');
    const overdrafts = project([pay, reminder, bill], [account('chq', -500)]);
    expect([...overdrafts.keys()]).toEqual(['bill']);
    expect(overdrafts.get('bill')?.[0].balance).toBe(-350);
  });

  describe('with transactions already entered for a later day', () => {
    const bill = schedule('bill', 'chq', -100, '2027-01-01');

    it('leaves a payment entered for March out of the balance on Jan 1', () => {
      const rows = [entered('chq', -3000, '2027-03-15')];
      expect(project([bill], [account('chq', 1000)], rows).size).toBe(0);
    });

    it('does not let a later deposit hide an overdraft', () => {
      const rows = [entered('chq', 5000, '2027-01-25')];
      const overdrafts = project([bill], [account('chq', 40)], rows);
      expect(overdrafts.get('bill')?.[0].balance).toBe(-60);
    });

    it('counts those of the days up to the bill, its own day included', () => {
      const later = schedule('later', 'chq', -1, '2027-02-01');
      const rows = [entered('chq', -30, '2026-12-30'), entered('chq', -30, '2027-01-01'), entered('chq', 5, '2027-01-01')];
      const overdrafts = project([bill, later], [account('chq', 100)], rows);
      expect(overdrafts.get('bill')?.[0].balance).toBe(-55);
    });

    it('ignores one whose day has come: the balance holds it by now', () => {
      expect(project([bill], [account('chq', 100)], [entered('chq', -30, '2026-12-27')]).size).toBe(0);
    });

    it('states nothing after today while they are not known, and names the accounts it left unchecked', () => {
      const overdue = schedule('overdue', 'sav', -10, '2026-12-20');
      const pay = schedule('pay', 'joint', 10, '2027-01-01');
      const accounts = [account('chq', 0), account('sav', 0), account('joint', 0)];
      const unknown = projection([bill, overdue, pay], accounts, null);
      expect([...unknown.overdrafts.keys()]).toEqual(['overdue']);
      expect(unknown.unchecked).toEqual(['Account chq']);
      expect(projection([bill, overdue, pay], accounts, []).unchecked).toEqual([]);
    });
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

describe('firstToOverdraw', () => {
  it('takes one occurrence for each account, the soonest', () => {
    const bills = [
      schedule('rent', 'chq', -10, '2027-01-02'),
      schedule('gym', 'chq', -10, '2027-01-03'),
      schedule('tax', 'sav', -10, '2027-01-04'),
    ];
    const overdrafts = project(bills, [account('chq', 0), account('sav', 0)]);
    expect([...firstToOverdraw(bills, overdrafts, new Set(['rent', 'gym', 'tax']))]).toEqual(['rent', 'tax']);
    expect([...firstToOverdraw(bills, overdrafts, new Set(['gym']))]).toEqual(['gym']);
  });
});
