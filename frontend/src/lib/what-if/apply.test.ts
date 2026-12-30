import { describe, expect, it } from 'vitest';
import {
  account, chequing, ids, madeUp, override, payments, permanent, rent, savings, schedule, TODAY,
} from '@/test/what-if/fixtures';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import { applyRequest, applyStateOf, skippableNow } from './apply';
import type { WhatIfChange } from './plan';
import { simulateWhatIf } from './simulate';

const byId = (accounts: Account[]) => new Map(accounts.map((a) => [a.id, a]));
const ACCOUNTS = byId([chequing, savings]);

const stateOf = (change: WhatIfChange, bill: ScheduledTransaction = rent, accounts = ACCOUNTS, today = TODAY) =>
  applyStateOf(change, simulateWhatIf([bill], [change], accounts).outcomes.get(change.id), bill, accounts, today);

const split = schedule(ids.rent, {
  isSplit: true,
  splits: [{ id: 's1', transferAccountId: null, categoryId: 'c', amount: -800 }] as never,
});
const investment = schedule(ids.rent, {
  isInvestment: true, investmentAction: 'BUY', settlementAccountId: ids.chequing, investmentForecastExchangeRate: 1,
});
const foreign = schedule(ids.rent, { originalAmount: -600, originalCurrencyCode: 'EUR', exchangeRate: 1.3333 });
const estimated = schedule(ids.rent, {
  amountIsEstimated: true,
  amountEstimate: { status: 'estimated', months: { '2031-01': { amount: -50, basis: 'recent' } } } as never,
});
const paidLoan = byId([chequing, account('loan', { accountType: 'LOAN', scheduledTransactionId: ids.rent })]);

describe('applyStateOf', () => {
  const january = ['2031-01-05'];
  const february = ['2031-02-05'];
  const READY = { state: 'ready' };
  const notYet = (reason: string) => ({ state: 'notYet', reason });
  const editor = (kind: 'bill' | 'payment', slot: string) => ({ state: 'editor', editor: kind, slot, amount: -900 });

  it.each<[string, WhatIfChange, ScheduledTransaction, Map<string, Account>, object]>([
    ['one payment of a simple bill', payments(january, { amount: -900 }), rent, ACCOUNTS, READY],
    ['a day of a split', payments(january, { shiftDays: 2 }), split, ACCOUNTS, READY],
    ['an amount of a split', payments(february, { amount: -900 }), split, ACCOUNTS, editor('payment', '2031-02-05')],
    ['an amount of an investment', payments(january, { amount: -900 }), investment, ACCOUNTS, editor('payment', '2031-01-05')],
    ['an amount of a loan payment', payments(january, { amount: -900 }), rent, paidLoan, editor('payment', '2031-01-05')],
    [
      'an amount of a payment with lines of its own', payments(january, { amount: -900 }),
      schedule(ids.rent, { futureOverrides: [override('2031-01-05', { isSplit: true, splits: [] as never })] }),
      ACCOUNTS, editor('payment', '2031-01-05'),
    ],
    ['a later skip of a simple bill', payments(february, { skip: true }), rent, ACCOUNTS, READY],
    ['the next skip of a loan payment', payments(january, { skip: true }), rent, paidLoan, READY],
    ['a later skip of a loan payment', payments(february, { skip: true }), rent, paidLoan, notYet('laterSkip')],
    ['a later skip of an investment', payments(february, { skip: true }), investment, ACCOUNTS, notYet('laterSkip')],
    ['a permanent amount', permanent('2031-01-05', { amount: -900 }), rent, ACCOUNTS, READY],
    ['a later permanent amount', permanent('2031-02-05', { amount: -900 }), rent, ACCOUNTS, READY],
    ['a permanent amount of a split', permanent('2031-01-05', { amount: -900 }), split, ACCOUNTS, editor('bill', '2031-01-05')],
    ['a later one of a split', permanent('2031-02-05', { amount: -900 }), split, ACCOUNTS, notYet('laterAmount')],
    ['a permanent amount of a foreign bill', permanent('2031-01-05', { amount: -900 }), foreign, ACCOUNTS, editor('bill', '2031-01-05')],
    ['one payment of a foreign bill', payments(january, { amount: -900 }), foreign, ACCOUNTS, READY],
    ['a permanent amount of an estimated bill', permanent('2031-01-05', { amount: -900 }), estimated, ACCOUNTS, READY],
    ['a later one of an estimated bill', permanent('2031-02-05', { amount: -900 }), estimated, ACCOUNTS, notYet('laterEstimate')],
    ['a frequency', permanent('2031-01-05', { frequency: 'WEEKLY' }), split, ACCOUNTS, READY],
    ['a later frequency', permanent('2031-02-05', { frequency: 'WEEKLY' }), rent, ACCOUNTS, notYet('laterPattern')],
    ['a later first day', permanent('2031-02-05', { firstDate: '2031-02-07' }), rent, ACCOUNTS, notYet('laterPattern')],
    ['a later stop of a split', permanent('2031-02-05', { stop: true }), split, ACCOUNTS, READY],
    ['a made-up item', madeUp(), rent, ACCOUNTS, READY],
    ['a bill that is inactive', payments(january, { amount: -900 }), schedule(ids.rent, { isActive: false }), ACCOUNTS, { state: 'gone' }],
  ])('of %s', (_name, change, bill, accounts, expected) => {
    expect(stateOf(change, bill, accounts)).toEqual(expected);
  });

  it.each<[string, WhatIfChange, ScheduledTransaction, object]>([
    ['a made-up item', madeUp({ date: '2031-01-09' }), rent, notYet('datePast')],
    ['a payment moved to a day gone by', payments(january, { shiftDays: 4 }), rent, notYet('datePast')],
    ['its amount in its own editor', payments(january, { amount: -900, shiftDays: 4 }), split, notYet('datePast')],
    ['a first day gone by', permanent('2031-01-05', { firstDate: '2031-01-09' }), rent, notYet('datePast')],
    ['a payment moved to today', payments(january, { shiftDays: 5 }), rent, READY],
    ['a skip of an overdue payment', payments(january, { skip: true }), rent, READY],
    ['an amount of an overdue payment', payments(january, { amount: -900 }), rent, READY],
  ])('on January 10, of %s', (_name, change, bill, expected) => {
    expect(stateOf(change, bill, ACCOUNTS, '2031-01-10')).toEqual(expected);
  });
});

describe('skippableNow', () => {
  it('counts the payments next in line and none behind a kept one', () => {
    expect(skippableNow(rent, ['2031-01-05', '2031-02-05', '2031-04-05'], ACCOUNTS)).toBe(2);
    expect(skippableNow(rent, ['2031-02-05'], ACCOUNTS)).toBe(0);
  });
});

describe('applyRequest', () => {
  it('sends the chosen changes with the schedules as this page read them', () => {
    const edited = schedule(ids.rent, { futureOverrides: [override('2031-03-05')] });
    const untouched = schedule(ids.pay);
    expect(
      applyRequest(
        [edited, untouched],
        [
          payments(['2030-12-05', '2031-01-05'], { amount: -900, shiftDays: 3 }),
          permanent('2031-01-06', { amount: -700 }),
          madeUp({ payments: 4, frequency: 'MONTHLY' }),
        ],
        ACCOUNTS,
      ),
    ).toEqual({
      seen: [
        {
          id: ids.rent,
          updatedAt: '2030-12-01T00:00:00.000Z',
          nextDueDate: '2031-01-05',
          overrides: [{ id: 'o-2031-03-05', updatedAt: '2030-12-02T00:00:00.000Z' }],
        },
      ],
      // The slots still to come, never the ones the plan was made with.
      scheduleChanges: [
        {
          scheduledTransactionId: ids.rent, from: '2031-02-05', stop: false, amount: -700, firstDate: null, frequency: null,
        },
      ],
      occurrenceChanges: [
        { scheduledTransactionId: ids.rent, slots: ['2031-01-05'], skip: false, amount: -900, shiftDays: 3 },
      ],
      newSchedules: [
        {
          id: ids.madeUp, name: 'Roof', accountId: ids.chequing, transferAccountId: null, categoryId: null,
          amount: -500, date: '2031-02-01', frequency: 'MONTHLY', payments: 4,
        },
      ],
    });
  });

  it('leaves out a change with nothing to act on', () => {
    expect(applyRequest([], [payments(['2031-01-05'], { skip: true })], ACCOUNTS)).toEqual({
      seen: [], scheduleChanges: [], occurrenceChanges: [], newSchedules: [],
    });
  });

  it('judges the slots without the changes that were not chosen', () => {
    // On its own the skip still has its payment: the stop was left unticked.
    const { occurrenceChanges } = applyRequest([rent], [payments(['2031-03-05'], { skip: true })], ACCOUNTS);
    expect(occurrenceChanges[0].slots).toEqual(['2031-03-05']);
  });
});
