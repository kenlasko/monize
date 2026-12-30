import { describe, expect, it } from 'vitest';
import {
  account, chequing, ids, madeUp, override, payments, permanent, rent, savings, schedule, TODAY,
} from '@/test/what-if/fixtures';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import {
  billChangeFrom, billEntryFrom, emptyBillEntry, emptyNewItem, newItemEntryFrom, newItemFrom, paymentsOf,
  settlementCurrency, type BillEntry, type NewItemEntry,
} from './entry';
import { WHAT_IF_MAX_CHANGES, type WhatIfChange } from './plan';

const ACCOUNTS = new Map([chequing, savings].map((a) => [a.id, a]));
const base = { id: ids.payments, enabled: true, today: TODAY };

const entryOf = (fields: Partial<BillEntry>): BillEntry => ({ ...emptyBillEntry(rent, '2031-01-05'), ...fields });
const build = (fields: Partial<BillEntry>, bill: ScheduledTransaction = rent, plan: WhatIfChange[] = []) =>
  billChangeFrom(entryOf(fields), bill, paymentsOf(bill, ACCOUNTS), plan, base);

describe('billChangeFrom', () => {
  it.each<[string, Partial<BillEntry>, object]>([
    ['another amount once', { amount: { value: 1000 } }, { slots: ['2031-01-05'], amount: -1000, shiftDays: null, skip: false }],
    ['another day once', { date: '2031-01-25' }, { slots: ['2031-01-05'], amount: null, shiftDays: 20 }],
    ['an amount of zero', { amount: { value: 0 } }, { amount: 0 }],
    ['a skip, whatever else was typed', { drop: true, amount: { value: 5 }, date: '2030-01-01' }, { skip: true, amount: null, shiftDays: null }],
    ['some payments', { scope: 'several', count: 2, amount: { value: 1 } }, { slots: ['2031-01-05', '2031-02-05'], amount: -1 }],
    [
      'some months of a biweekly bill are counted by the calendar',
      { scope: 'several', count: 2, unit: 'months', days: -3 },
      { slots: ['2031-01-05', '2031-02-05'], shiftDays: -3 },
    ],
    ['for good', { scope: 'onwards', slot: '2031-02-05', amount: { value: 900 } }, { kind: 'schedule', from: '2031-02-05', amount: -900, stop: false }],
    ['another frequency', { scope: 'onwards', frequency: 'WEEKLY' }, { frequency: 'WEEKLY', amount: null, firstDate: null }],
    ['a stop', { scope: 'onwards', drop: true, frequency: 'WEEKLY' }, { stop: true, frequency: null }],
  ])('reads %s', (_name, fields, expected) => {
    expect(build(fields)).toMatchObject({ problem: null, change: expected });
  });

  it.each<[string, Partial<BillEntry>, string]>([
    ['the same amount', { amount: { value: 800 } }, 'nothing'],
    ['an emptied amount', { amount: { value: undefined } }, 'nothing'],
    ['the same day', { date: '2031-01-05' }, 'nothing'],
    ['the same frequency', { scope: 'onwards', frequency: 'MONTHLY' }, 'nothing'],
    ['a day gone by', { date: '2030-12-31' }, 'datePast'],
    ['a day too far', { date: '2032-06-01' }, 'dateFar'],
    ['too many days', { scope: 'several', days: 400 }, 'days'],
    ['no number of payments', { scope: 'several', count: undefined, days: 1 }, 'count'],
    ['a payment that is gone', { slot: '2030-12-05', drop: true }, 'payment'],
  ])('refuses %s', (_name, fields, problem) => {
    expect(build(fields)).toEqual({ change: null, problem });
  });

  it('keeps the direction of the bill it changes', () => {
    const deposit = schedule(ids.rent, { amount: 900 });
    expect(build({ amount: { value: 950 } }, deposit).change?.kind).toBe('occurrences');
    expect(build({ amount: { value: 950 } }, deposit)).toMatchObject({ change: { amount: 950 } });
  });

  it('counts an amount as different while one covered payment is not at it', () => {
    const edited = schedule(ids.rent, { futureOverrides: [override('2031-02-05', { amount: -10 })] });
    expect(build({ scope: 'several', count: 2, amount: { value: 800 } }, edited)).toMatchObject({ change: { amount: -800 } });
  });

  it('refuses a second change of the same payment, or of the same bill for good', () => {
    const other = { ...payments(['2031-01-05'], { amount: -1 }), id: 'other' };
    expect(build({ drop: true }, rent, [other]).problem).toBe('clash');
    expect(build({ drop: true, slot: '2031-02-05' }, rent, [other]).problem).toBeNull();
    expect(build({ scope: 'onwards', drop: true }, rent, [permanent('2031-05-05')]).problem).toBe('clash');
    // Its own earlier version is not another change.
    expect(build({ drop: true }, rent, [payments(['2031-01-05'])]).problem).toBeNull();
  });

  it('refuses one change too many, and not an edit of a full plan', () => {
    const full = Array.from({ length: WHAT_IF_MAX_CHANGES }, (_, i) => madeUp({ id: `n-${i}` }));
    expect(build({ drop: true }, rent, full).problem).toBe('full');
    expect(build({ drop: true }, rent, [...full.slice(1), payments(['2031-01-05'])]).problem).toBeNull();
  });
});

describe('billEntryFrom', () => {
  it.each<[string, WhatIfChange]>([
    ['one payment', payments(['2031-02-05'], { amount: -5, shiftDays: 4 })],
    ['several payments', payments(['2031-01-05', '2031-02-05'], { amount: -5, shiftDays: -2 })],
    ['a skip', payments(['2031-01-05'], { skip: true })],
    ['a permanent change', permanent('2031-02-05', { amount: -5, firstDate: '2031-02-09', frequency: 'WEEKLY' })],
    ['a stop', permanent('2031-02-05', { stop: true })],
  ])('reads %s back as it was', (_name, change) => {
    if (change.kind === 'new') throw new Error('not a bill change');
    const entry = billEntryFrom(change, paymentsOf(rent, ACCOUNTS));
    const { id, enabled } = change;
    expect(billChangeFrom(entry, rent, paymentsOf(rent, ACCOUNTS), [change], { id, enabled, today: TODAY }).change).toEqual(change);
  });

  it('opens on the payments still to come', () => {
    const later = schedule(ids.rent, { nextDueDate: '2031-02-05' });
    const entry = billEntryFrom(payments(['2031-01-05', '2031-02-05', '2031-03-05'], { amount: -5 }), paymentsOf(later, ACCOUNTS));
    expect(entry).toMatchObject({ scope: 'several', slot: '2031-02-05', count: 2 });
  });

  it('leaves a new date behind with the payment it was for', () => {
    const later = schedule(ids.rent, { nextDueDate: '2031-02-05' });
    const change = permanent('2031-01-05', { amount: -5, firstDate: '2031-01-10' });
    expect(billEntryFrom(change, paymentsOf(later, ACCOUNTS))).toMatchObject({
      scope: 'onwards', slot: '2031-02-05', date: null, amount: { value: 5 },
    });
  });
});

describe('newItemFrom', () => {
  const item: NewItemEntry = { ...emptyNewItem(TODAY), name: ' Roof ', accountId: ids.chequing, amount: 500 };
  const make = (fields: Partial<NewItemEntry>, plan: WhatIfChange[] = []) => newItemFrom({ ...item, ...fields }, plan, base);

  it.each<[string, Partial<NewItemEntry>, object]>([
    ['a bill', {}, { name: 'Roof', amount: -500, transferAccountId: null, categoryId: null, payments: null, date: TODAY }],
    ['a deposit', { type: 'deposit' }, { amount: 500 }],
    ['a transfer', { type: 'transfer', transferAccountId: ids.savings }, { amount: -500, transferAccountId: ids.savings }],
    ['a number of payments', { payments: 3 }, { payments: 3 }],
    ['one payment only', { frequency: 'ONCE', payments: 3 }, { frequency: 'ONCE', payments: null }],
  ])('reads %s', (_name, fields, expected) => {
    expect(make(fields)).toMatchObject({ problem: null, change: expected });
  });

  it.each<[string, Partial<NewItemEntry>, string]>([
    ['no name', { name: '  ' }, 'name'],
    ['no account', { accountId: '' }, 'account'],
    ['nowhere to go', { type: 'transfer' }, 'toAccount'],
    ['the same account twice', { type: 'transfer', transferAccountId: ids.chequing }, 'sameAccount'],
    ['no amount', { amount: 0 }, 'amount'],
    ['no date', { date: '' }, 'datePast'],
    ['a day gone by', { date: '2030-12-31' }, 'datePast'],
    ['no payments', { payments: 0 }, 'payments'],
  ])('refuses %s', (_name, fields, problem) => {
    expect(make(fields)).toEqual({ change: null, problem });
  });

  it('reads a stored item back as it was', () => {
    for (const stored of [
      madeUp(), madeUp({ amount: 5, categoryId: 'c', frequency: 'WEEKLY', payments: 2 }), madeUp({ transferAccountId: ids.savings }),
    ]) {
      expect(newItemFrom(newItemEntryFrom(stored), [stored], { id: stored.id, enabled: true, today: TODAY }).change).toEqual(stored);
    }
  });
});

describe('settlementCurrency', () => {
  it('is that of the account the cash leaves', () => {
    const euros = account('euros', { currencyCode: 'EUR' });
    const trade = schedule('trade', { isInvestment: true, investmentFundingAccountId: 'euros' });
    expect(settlementCurrency(trade, new Map([['euros', euros]]))).toBe('EUR');
    expect(settlementCurrency(trade, new Map())).toBe('USD');
  });
});
