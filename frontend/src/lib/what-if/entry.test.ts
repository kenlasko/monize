import { describe, expect, it } from 'vitest';
import {
  account, chequing, ids, madeUp, override, payments, permanent, rent, savings, schedule, TODAY,
} from '@/test/what-if/fixtures';
import type { Category } from '@/types/category';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import {
  amountNow, billChangeFrom, billEntryFrom, comesIn, directionUnknown, emptyBillEntry, emptyNewItem, newItemEntryFrom, newItemFrom, paymentsOf,
  settlementCurrency, startingPayments, withEntry, type BillEntry, type NewItemEntry,
} from './entry';
import { WHAT_IF_MAX_CHANGES, type WhatIfChange, type WhatIfNewItem } from './plan';

const ACCOUNTS = new Map([chequing, savings].map((a) => [a.id, a]));
const base = { id: ids.payments, enabled: true, today: TODAY };

const entryOf = (fields: Partial<BillEntry>): BillEntry => ({ ...emptyBillEntry(rent, '2031-01-05'), ...fields });
const build = (fields: Partial<BillEntry>, bill: ScheduledTransaction = rent, plan: WhatIfChange[] = []) =>
  billChangeFrom(entryOf(fields), bill, paymentsOf(bill, ACCOUNTS, [], { edited: fields.scope !== 'onwards' }), plan, base);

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
    ['days that put the first of them before today', { scope: 'several', days: -5 }, 'daysPast'],
    ['no number of payments', { scope: 'several', count: undefined, days: 1 }, 'count'],
    ['the day of the bill itself, for good', { scope: 'onwards', date: '2031-01-05' }, 'nothing'],
    ['a new day among the payments that still come', { scope: 'onwards', slot: '2031-03-05', date: '2031-01-20' }, 'dateOverlap'],
    ['the day of the payment before', { scope: 'onwards', slot: '2031-03-05', date: '2031-02-05' }, 'dateOverlap'],
    ['a payment that is gone', { slot: '2030-12-05', drop: true }, 'payment'],
  ])('refuses %s', (_name, fields, problem) => {
    expect(build(fields)).toEqual({ change: null, problem });
  });

  it('keeps the direction of the bill it changes', () => {
    const deposit = schedule(ids.rent, { amount: 900 });
    expect(build({ amount: { value: 950 } }, deposit).change?.kind).toBe('occurrences');
    expect(build({ amount: { value: 950 } }, deposit)).toMatchObject({ change: { amount: 950 } });
  });

  it.each<[string, object | null, boolean | null, number]>([
    ['is money out until told otherwise', null, null, -50],
    ['is money in when that is picked', null, true, 50],
    ['is money in under an income category', { categoryType: 'income' }, null, 50],
    ['is what was picked over its category', { categoryType: 'income' }, false, -50],
  ])('a reminder of 0 %s', (_name, category, incoming, amount) => {
    const reminder = schedule(ids.rent, { amount: 0, category: category as never });
    expect(directionUnknown(reminder, paymentsOf(reminder, ACCOUNTS)[0])).toBe(true);
    expect(build({ amount: { value: 50 }, incoming }, reminder)).toMatchObject({ change: { amount } });
  });

  it('asks no direction of a bill that has one, or of a transfer', () => {
    expect(directionUnknown(rent, paymentsOf(rent, ACCOUNTS)[0])).toBe(false);
    expect(comesIn(rent, undefined, true)).toBe(false);
    const transfer = schedule(ids.rent, { amount: 0, isTransfer: true, transferAccountId: ids.savings });
    expect(directionUnknown(transfer, paymentsOf(transfer, ACCOUNTS)[0])).toBe(false);
    expect(comesIn(transfer, undefined, true)).toBe(false);
  });

  it('measures one payment against what the plan already makes of its bill', () => {
    const plan = [permanent('2031-01-05', { amount: -1000 })];
    const after = paymentsOf(rent, ACCOUNTS, plan);
    expect(after[0].amount).toBe(-1000);
    const change = (value: number) => billChangeFrom(entryOf({ amount: { value } }), rent, after, plan, base);
    // Back to the usual amount for one payment is a difference now; the planned one is not.
    expect(change(800)).toMatchObject({ change: { amount: -800 } });
    expect(change(1000).problem).toBe('nothing');
  });

  it('has the payments of the frequency planned, and none after a planned stop', () => {
    expect(paymentsOf(rent, ACCOUNTS, [permanent('2031-01-05', { frequency: 'WEEKLY' })])[1].slotDate).toBe('2031-01-12');
    expect(paymentsOf(rent, ACCOUNTS, [permanent('2031-03-05', { stop: true })]).map((p) => p.slotDate)).toEqual([
      '2031-01-05', '2031-02-05',
    ]);
    // Another bill's change, or one of a single payment, is not this bill's.
    expect(paymentsOf(rent, ACCOUNTS, [permanent('2031-01-05', { stop: true, scheduleId: ids.pay })])).toHaveLength(
      paymentsOf(rent, ACCOUNTS).length,
    );
  });

  it('covers no part of a run longer than one change can name', () => {
    const daily = schedule(ids.rent, { frequency: 'DAILY' });
    const months = (count: number) => build({ scope: 'several', unit: 'months', count, amount: { value: 1 } }, daily);
    expect(months(6)).toEqual({ change: null, problem: 'tooMany' });
    expect(months(3).change).toMatchObject({ kind: 'occurrences' });
    const { change } = build({ scope: 'several', slot: '2031-04-20', count: 90, amount: { value: 1 } }, daily);
    expect(change?.kind === 'occurrences' && change.slots.length).toBe(90);
    expect(build({ scope: 'several', count: 121, amount: { value: 1 } }, daily).problem).toBe('tooMany');
  });

  it.each<[string, Partial<ScheduledTransaction>, Partial<BillEntry>, number, string]>([
    ['100 months', {}, { count: 100 }, 100, '2039-04-05'],
    ['10 years of a yearly bill', { frequency: 'YEARLY' }, { count: 10 }, 10, '2040-01-05'],
    ['120 months from a payment years ahead', {}, { count: 120, slot: '2035-12-05' }, 120, '2045-11-05'],
  ])('covers all of %s', (_name, fields, entry, length, last) => {
    const { change } = build({ scope: 'several', amount: { value: 1 }, ...entry }, schedule(ids.rent, fields));
    const slots = change?.kind === 'occurrences' ? change.slots : [];
    expect([slots.length, slots.at(-1)]).toEqual([length, last]);
  });

  it('starts within five years and as many payments as one change names, or where it does already', () => {
    const starts = (fields: Partial<ScheduledTransaction>, slot = '2031-01-05') =>
      startingPayments(paymentsOf(schedule(ids.rent, fields), ACCOUNTS), slot).map((p) => p.slotDate);
    expect([starts({}).length, starts({}).at(-1)]).toEqual([60, '2035-12-05']);
    expect(starts({ frequency: 'DAILY' })).toHaveLength(120);
    expect(starts({}, '2036-05-05').at(-1)).toBe('2036-05-05');
    expect(startingPayments([], '2031-01-05')).toEqual([]);
  });

  it("dates a bill for good from its own day, not from the next payment's edit", () => {
    const moved = schedule(ids.rent, { futureOverrides: [override('2031-01-05', { overrideDate: '2031-01-08' })] });
    expect(build({ scope: 'onwards', date: '2031-01-05' }, moved).problem).toBe('nothing');
    expect(build({ scope: 'onwards', date: '2031-01-08' }, moved)).toMatchObject({ change: { firstDate: '2031-01-08' } });
    // The one payment goes back to the bill's day.
    expect(build({ date: '2031-01-05' }, moved)).toMatchObject({ change: { shiftDays: 0 } });
  });

  it("changes a bill's own amount for good, not the one its next payment was edited to", () => {
    const edited = schedule(ids.rent, { futureOverrides: [override('2031-01-05', { amount: -640 })] });
    expect(build({ scope: 'onwards', amount: { value: 800 } }, edited).problem).toBe('nothing');
    expect(build({ scope: 'onwards', amount: { value: 640 } }, edited)).toMatchObject({ change: { amount: -640 } });
    const three = paymentsOf(edited, ACCOUNTS).slice(0, 3);
    expect([amountNow(three), amountNow(three.slice(1)), amountNow([])]).toEqual([null, -800, null]);
  });

  it('counts an amount as different while one covered payment is not at it', () => {
    const edited = schedule(ids.rent, { futureOverrides: [override('2031-02-05', { amount: -10 })] });
    expect(build({ scope: 'several', count: 2, amount: { value: 800 } }, edited)).toMatchObject({ change: { amount: -800 } });
  });

  it('refuses a second change of the same payment, or of the same bill for good', () => {
    const other = { ...payments(['2031-01-05'], { amount: -1 }), id: 'other' };
    expect(build({ drop: true }, rent, [other])).toEqual({ change: null, problem: 'clash', clash: other });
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

  it('keeps the payments it was made for until others are picked', () => {
    const change = payments(['2031-01-05', '2031-02-05', '2031-03-05'], { amount: -5 });
    const weekly = paymentsOf(rent, ACCOUNTS, [permanent('2031-01-05', { frequency: 'WEEKLY' })]);
    const both = payments(['2031-01-05', '2031-01-19'], { amount: -5 });
    const entry = billEntryFrom(both, weekly);
    const save = (of: BillEntry) => billChangeFrom(of, rent, weekly, [both], base).change;
    expect(save(withEntry(entry, { amount: { value: 6 } }))).toMatchObject({ slots: both.slots, amount: -6 });
    expect(save(withEntry(entry, { count: 3 }))).toMatchObject({ slots: ['2031-01-05', '2031-01-12', '2031-01-19'] });
    expect(billEntryFrom(change, paymentsOf(rent, ACCOUNTS)).slots).toEqual(change.slots);
  });

  it('is on the next payment when all of its own are gone', () => {
    const later = paymentsOf(schedule(ids.rent, { nextDueDate: '2031-04-05' }), ACCOUNTS);
    expect(billEntryFrom(payments(['2031-01-05'], { amount: -5 }), later)).toMatchObject({ scope: 'one', slot: '2031-04-05' });
    expect(billEntryFrom(payments(['2031-01-05', '2031-02-05'], { amount: -5 }), later)).toMatchObject({
      scope: 'several', slot: '2031-04-05', count: 2, slots: null,
    });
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

  const category = { id: 'c', name: 'Pay', categoryType: 'expense' } as Category;

  it('drops a category that is gone or does not go with it', () => {
    const items: [WhatIfNewItem, Category[]][] = [
      [madeUp({ categoryId: 'c' }), []],
      [madeUp({ categoryId: 'c' }), [{ ...category, categoryType: 'transfer' }]],
    ];
    for (const [item, categories] of items) expect(newItemEntryFrom(item, categories).categoryId).toBe('');
  });

  it('reads a stored item back as it was', () => {
    for (const stored of [
      madeUp(), madeUp({ amount: 5, categoryId: 'c', frequency: 'WEEKLY', payments: 2 }), madeUp({ transferAccountId: ids.savings }),
    ]) {
      expect(newItemFrom(newItemEntryFrom(stored, [category]), [stored], { id: stored.id, enabled: true, today: TODAY }).change).toEqual(stored);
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
