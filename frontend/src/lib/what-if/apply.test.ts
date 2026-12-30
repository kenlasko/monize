import { describe, expect, it } from 'vitest';
import {
  account, chequing, ids, madeUp, override, payments, permanent, rent, savings, schedule, TODAY,
} from '@/test/what-if/fixtures';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import { applyRequest, applyRows, skippableNow } from './apply';
import { paymentsOf } from './entry';
import type { WhatIfChange } from './plan';

const byId = (accounts: Account[]) => new Map(accounts.map((a) => [a.id, a]));
const ACCOUNTS = byId([chequing, savings]);

const stateOf = (change: WhatIfChange, bill: ScheduledTransaction = rent, accounts = ACCOUNTS, today = TODAY) =>
  applyRows([change], [bill], accounts, today, new Set(), [])[0].apply;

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

describe('applyRows', () => {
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
    [
      'an amount of a trade at no known rate', payments(january, { amount: -900 }),
      { ...investment, investmentForecastExchangeRate: null, investmentSecurity: { currencyCode: 'EUR' } as never }, ACCOUNTS,
      { ...notYet('unknownRate'), pair: { from: 'EUR', to: 'USD' } },
    ],
    [
      'a day of a trade at no known rate', payments(january, { shiftDays: 2 }),
      { ...investment, investmentForecastExchangeRate: null }, ACCOUNTS, READY,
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

describe('applyRows of a made-up item', () => {
  const of = (categoryType: Category['categoryType']) => ({ id: 'c', categoryType }) as Category;
  const stateIn = (categories: Category[]) =>
    applyRows([madeUp({ categoryId: 'c' })], [], ACCOUNTS, TODAY, new Set(), categories)[0].apply;

  it('waits for another category when its own is gone or is for transfers', () => {
    expect(stateIn([of('expense')])).toEqual({ state: 'ready' });
    expect(stateIn([])).toEqual({ state: 'notYet', reason: 'category' });
    expect(stateIn([of('transfer')])).toEqual({ state: 'notYet', reason: 'category' });
  });
});

describe('applyRows of a payment only a permanent change makes', () => {
  const weekly = permanent('2031-01-05', { frequency: 'WEEKLY' });
  const second = ['2031-01-12'];
  const rowsOf = (changes: WhatIfChange[], bill = rent, unticked: string[] = []) =>
    applyRows(changes, [bill], ACCOUNTS, TODAY, new Set(unticked), []);
  const needsOther = { state: 'notYet', reason: 'needsOther' };

  it('is ready along with that change, and waits for it when it is unticked', () => {
    const plan = [weekly, payments(second, { skip: true })];
    expect(rowsOf(plan).map((r) => r.apply.state)).toEqual(['ready', 'ready']);
    expect(rowsOf(plan, rent, [weekly.id]).map((r) => r.apply)).toEqual([{ state: 'ready' }, needsOther]);
  });

  it('waits when that change cannot be stored here itself', () => {
    const both = permanent('2031-01-05', { frequency: 'WEEKLY', amount: -900 });
    expect(rowsOf([both, payments(second, { shiftDays: 1 })], split).map((r) => r.apply)).toEqual([
      { state: 'editor', editor: 'bill', slot: '2031-01-05', amount: -900 }, needsOther,
    ]);
  });

  it('opens no editor on it before that change is stored, ticked or not', () => {
    expect(rowsOf([weekly, payments(second, { amount: -900 })], split)[1].apply).toEqual(needsOther);
    // The payment the bill has either way can be finished at once.
    expect(rowsOf([weekly, payments(['2031-01-05'], { amount: -900 })], split)[1].apply).toMatchObject({
      state: 'editor', slot: '2031-01-05',
    });
  });

  it('waits when only some of its payments are there without that change', () => {
    const plan = [weekly, payments(['2031-01-05', '2031-01-12'], { amount: -900 })];
    expect(rowsOf(plan, rent, [weekly.id])[1].apply).toEqual(needsOther);
  });

  it('is ready once the stop that would take its payment is unticked', () => {
    const stop = permanent('2031-02-05', { stop: true });
    const plan = [stop, payments(['2031-02-05'], { skip: true })];
    expect(rowsOf(plan)[1].apply).toEqual({ state: 'gone' });
    expect(rowsOf(plan, rent, [stop.id])[1].apply).toEqual({ state: 'ready' });
  });

  it('counts the skips behind another payment on the pattern being stored', () => {
    const plan = [weekly, payments(['2031-01-05', '2031-01-12'], { skip: true })];
    expect(rowsOf(plan)[1].laterSkips).toBe(0);
    expect(rowsOf([payments(['2031-02-05'], { skip: true })])[0].laterSkips).toBe(1);
  });

  it('is always in the request when it is ready', () => {
    const plan = [weekly, payments(second, { skip: true }), madeUp()];
    for (const unticked of [[], [weekly.id], [ids.payments], [ids.madeUp]]) {
      const ready = rowsOf(plan, rent, unticked).filter((r) => r.apply.state === 'ready' && !unticked.includes(r.change.id));
      const request = applyRequest([rent], ready.map((r) => r.change), ACCOUNTS);
      const stored = request.scheduleChanges.length + request.occurrenceChanges.length + request.newSchedules.length;
      expect(stored).toBe(ready.length);
    }
  });
});

describe('applyRows of several skips of one bill', () => {
  const skip = (id: string, ...slots: string[]) => ({ ...payments(slots, { skip: true }), id });
  const [january, february, april] = ['2031-01-05', '2031-02-05', '2031-04-05'];
  const states = (changes: WhatIfChange[], unticked: string[] = [], accounts = paidLoan) =>
    applyRows(changes, [rent], accounts, TODAY, new Set(unticked), []).map((r) => (r.apply.state === 'ready' ? r.laterSkips : r.apply));
  const laterSkip = { state: 'notYet', reason: 'laterSkip' };

  it('takes the ticked ones as one run', () => {
    expect(states([skip('b', february), skip('a', january)])).toEqual([0, 0]);
    expect(states([skip('b', february), skip('a', january)], ['a'])).toEqual([laterSkip, 0]);
    expect(states([skip('b', february), skip('a', january)], ['a'], ACCOUNTS)).toEqual([1, 0]);
  });

  it('counts on no payment of a skip that cannot be stored', () => {
    // March is behind February, whose own change also names a payment behind April.
    const march = '2031-03-05';
    expect(states([skip('a', january), skip('b', february, '2031-05-05'), skip('c', march)])).toEqual([0, laterSkip, laterSkip]);
    expect(states([skip('a', january), skip('b', february, april), skip('c', march)])).toEqual([0, 0, 0]);
  });

  it('sends them in order as one change', () => {
    const { occurrenceChanges } = applyRequest(
      [rent], [skip('b', february, april), payments(['2031-03-05'], { amount: -1 }), skip('a', january)], ACCOUNTS,
    );
    expect(occurrenceChanges).toEqual([
      { scheduledTransactionId: ids.rent, slots: [january, february, april], skip: true, amount: null, shiftDays: null },
      { scheduledTransactionId: ids.rent, slots: ['2031-03-05'], skip: false, amount: -1, shiftDays: null },
    ]);
  });
});

describe('skippableNow', () => {
  it('counts the payments next in line and none behind a kept one', () => {
    const pending = paymentsOf(rent, ACCOUNTS);
    expect(skippableNow(pending, ['2031-01-05', '2031-02-05', '2031-04-05'])).toBe(2);
    expect(skippableNow(pending, ['2031-02-05'])).toBe(0);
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
