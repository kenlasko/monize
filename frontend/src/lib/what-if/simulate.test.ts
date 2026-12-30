import { describe, expect, it } from 'vitest';
import { buildForecast, buildMultiAccountForecast } from '@/lib/forecast';
import {
  account, chequing, ids, madeUp, override, pay, payments, permanent, rent, savings, schedule, TODAY,
} from '@/test/what-if/fixtures';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import type { WhatIfChange } from './plan';
import { simulateWhatIf } from './simulate';

const simulate = (changes: WhatIfChange[], schedules = [rent, pay], accounts = [chequing, savings]) =>
  simulateWhatIf(schedules, changes, new Map(accounts.map((a) => [a.id, a])));

/** The chequing balance at the end of each day, as its chart draws it. */
function balances(changes: WhatIfChange[], days: string[], schedules = [rent, pay], accounts = [chequing, savings]) {
  const { points, ...withheld } = buildForecast(
    accounts, simulate(changes, schedules, accounts).schedules, '90days', ids.chequing, [], undefined, TODAY,
  );
  if (points.length === 0) return withheld;
  return days.map((day) => points.filter((p) => p.date <= day).at(-1)?.balance);
}

const DAYS = ['2031-01-05', '2031-01-20', '2031-02-05', '2031-02-20', '2031-03-05', '2031-03-20'];

// Every amount and date below is the table of docs/specs/bills-what-if.md section 3.
describe('the worked examples of the spec', () => {
  it.each<[string, WhatIfChange[], number[]]>([
    ['no change', [], [200, 1100, 300, 1200, 400, 1300]],
    ['rent 1,150 in January only', [payments(['2031-01-05'], { amount: -1150 })], [-150, 750, -50, 850, 50, 950]],
    ['rent 1,000 from February on', [permanent('2031-02-05', { amount: -1000 })], [200, 1100, 100, 1000, 0, 900]],
    [
      'rent 700 for 2 payments',
      [payments(['2031-01-05', '2031-02-05'], { amount: -700 })],
      [300, 1200, 500, 1400, 600, 1500],
    ],
    ["skip January's rent", [payments(['2031-01-05'], { skip: true })], [1000, 1900, 1100, 2000, 1200, 2100]],
    ["January's rent 20 days later", [payments(['2031-01-05'], { shiftDays: 20 })], [1000, 1900, 300, 1200, 400, 1300]],
    [
      'pay stops from February',
      [permanent('2031-02-20', { scheduleId: ids.pay, stop: true })],
      [200, 1100, 300, 300, -500, -500],
    ],
    ['a new bill of 500 on Feb 1', [madeUp()], [200, 1100, -200, 700, -100, 800]],
  ])('%s', (_name, changes, expected) => {
    expect(balances(changes, DAYS)).toEqual(expected);
  });

  it('leaves the schedules it was given as they were', () => {
    const given = [schedule(ids.rent, { nextOverride: override('2031-01-05', { amount: -1 }) }), pay];
    const before = structuredClone(given);
    simulate([payments(['2031-01-05'], { amount: -5 }), permanent('2031-02-05', { stop: true })], given);
    expect(given).toEqual(before);
  });

  it('ignores a change that is switched off', () => {
    const { schedules, outcomes, changedScheduleIds } = simulate([
      payments(['2031-01-05'], { skip: true, enabled: false }),
    ]);
    expect(schedules).toEqual([rent, pay]);
    expect([outcomes.size, changedScheduleIds.size]).toEqual([0, 0]);
  });
});

describe('a permanent change', () => {
  it('starts at the first payment still to come once its own is past', () => {
    const { outcomes } = simulate([permanent('2030-12-05', { amount: -1000 })]);
    expect(outcomes.get(ids.permanent)).toMatchObject({ from: '2031-01-05', fromNext: true });
  });

  it('does not put the new date of a payment made since on a later one', () => {
    // The January payment went out before the plan moving it to the 10th was
    // applied: on February's, the 10th of January would be paid a second time.
    const paid = schedule(ids.rent, { nextDueDate: '2031-02-05' });
    const { schedules, outcomes, changedScheduleIds } = simulate(
      [permanent('2031-01-05', { amount: -1000, firstDate: '2031-01-10' })],
      [paid],
    );
    expect(outcomes.get(ids.permanent)).toMatchObject({ gone: 'datedPayment' });
    expect(schedules).toEqual([paid]);
    expect(changedScheduleIds.size).toBe(0);
  });

  it('keeps the amount of a payment edited on its own, and says so', () => {
    const edited = schedule(ids.rent, { futureOverrides: [override('2031-02-05', { amount: -10 })] });
    const changes = [permanent('2031-01-05', { amount: -100 })];
    expect(balances(changes, ['2031-01-05', '2031-02-05', '2031-03-05'], [edited])).toEqual([900, 890, 790]);
    expect(simulate(changes, [edited]).outcomes.get(ids.permanent)?.keptEdits).toBe(1);
  });

  it('says how many payments before it are held at the amount they have now', () => {
    const edited = schedule(ids.rent, {
      futureOverrides: [override('2031-01-05', { amount: -10 }), override('2031-02-05', { overrideDate: '2031-02-09' })],
    });
    const heldBefore = (change: WhatIfChange) => simulate([change], [edited]).outcomes.get(ids.permanent)?.heldEarlier;
    expect(heldBefore(permanent('2031-04-05', { amount: -100 }))).toBe(2);
    expect(heldBefore(permanent('2031-04-05', { stop: true }))).toBe(0);
    expect(heldBefore(permanent('2031-01-05', { amount: -100 }))).toBe(0);
  });

  it('counts the payments left across the change', () => {
    const three = schedule(ids.rent, { occurrencesRemaining: 3 });
    expect(
      balances([permanent('2031-02-05', { amount: -100 })], ['2031-01-05', '2031-02-05', '2031-03-05', '2031-04-01'], [three]),
    ).toEqual([200, 100, 0, 0]);
    expect(
      balances([permanent('2031-02-05', { frequency: 'WEEKLY' })], ['2031-02-05', '2031-02-12', '2031-02-19'], [three]),
    ).toEqual([-600, -1400, -1400]);
  });

  it('moves the day and the frequency, and drops edits off the pattern', () => {
    const edited = schedule(ids.rent, { futureOverrides: [override('2031-02-05', { amount: -10 })] });
    const changes = [permanent('2031-01-05', { firstDate: '2031-01-10', frequency: 'BIWEEKLY', amount: -100 })];
    expect(balances(changes, ['2031-01-05', '2031-01-10', '2031-01-24', '2031-02-07'], [edited])).toEqual([
      1000, 900, 800, 700,
    ]);
    expect(simulate(changes, [edited]).outcomes.get(ids.permanent)).toMatchObject({ droppedEdits: 1, keptEdits: 0 });
  });

  it('drops no edit that is past the last payment but on the new pattern', () => {
    const edited = schedule(ids.rent, { occurrencesRemaining: 3, futureOverrides: [override('2031-03-05', { amount: -10 })] });
    expect(
      simulate([permanent('2031-01-05', { frequency: 'DAILY', amount: -5 })], [edited]).outcomes.get(ids.permanent),
    ).toMatchObject({ droppedEdits: 0, keptEdits: 0 });
  });

  it('looks as far ahead as the last edited or named payment', () => {
    // Twenty weeks of a daily bill are more payments than one change can name.
    const far = '2031-05-25';
    const edited = schedule(ids.rent, { frequency: 'WEEKLY', futureOverrides: [override(far, { amount: -10 })] });
    const { outcomes } = simulate(
      [permanent('2031-01-05', { frequency: 'DAILY' }), payments(['2031-06-01'], { amount: -5 })], [edited],
    );
    expect(outcomes.get(ids.permanent)).toMatchObject({ droppedEdits: 0 });
    expect(outcomes.get(ids.payments)).toMatchObject({ gone: null, slots: ['2031-06-01'] });
  });

  it.each<[string, WhatIfChange, object, object]>([
    ['a change starting', permanent('2037-01-05', { stop: true }), {}, { gone: null, from: '2037-01-05' }],
    ['payments', payments(['2031-01-05', '2039-01-05'], { skip: true }), {}, { missing: 0, slots: ['2031-01-05', '2039-01-05'] }],
    [
      'an edit left on the new pattern',
      permanent('2031-01-05', { frequency: 'QUARTERLY' }),
      { futureOverrides: [override('2039-01-05', { amount: -10 })] },
      { droppedEdits: 0 },
    ],
  ])('reaches %s many years ahead', (_name, change, fields, expected) => {
    expect(simulate([change], [schedule(ids.rent, fields)]).outcomes.get(change.id)).toMatchObject(expected);
  });

  it('gives an estimated bill an amount from that payment on', () => {
    const estimated = schedule(ids.rent, {
      amountIsEstimated: true,
      amountEstimate: { status: 'estimated', months: { '2031-01': { amount: -50, basis: 'recent' }, '2031-02': { amount: -60, basis: 'recent' } } } as never,
    });
    expect(
      balances([permanent('2031-02-05', { amount: -100 })], ['2031-01-05', '2031-02-05', '2031-03-05'], [estimated]),
    ).toEqual([950, 850, 750]);
  });
});

describe('payments', () => {
  it('keeps the slots it was made for when the bill moves on', () => {
    const later = schedule(ids.rent, { nextDueDate: '2031-02-05' });
    const change = payments(['2031-01-05', '2031-02-05', '2031-03-05'], { amount: -1 });
    expect(simulate([change], [later]).outcomes.get(change.id)).toMatchObject({
      gone: null,
      slots: ['2031-02-05', '2031-03-05'],
      missing: 1,
    });
    expect(balances([change], ['2031-02-05', '2031-03-05', '2031-04-01'], [later])).toEqual([999, 998, 998]);
  });

  it('counts a skipped payment toward the ones left', () => {
    const two = schedule(ids.rent, { occurrencesRemaining: 2 });
    expect(balances([payments(['2031-01-05'], { skip: true })], ['2031-02-05', '2031-03-05'], [two])).toEqual([200, 200]);
  });

  it('skips a one-time bill', () => {
    const once = schedule(ids.rent, { frequency: 'ONCE' });
    expect(balances([payments(['2031-01-05'], { skip: true })], ['2031-02-05'], [once])).toEqual([1000]);
  });

  it('keeps an edited amount when only the day moves, and the day when only the amount does', () => {
    const edited = schedule(ids.rent, { nextOverride: override('2031-01-05', { amount: -10, overrideDate: '2031-01-08' }) });
    const days = ['2031-01-05', '2031-01-07', '2031-01-08'];
    expect(balances([payments(['2031-01-05'], { shiftDays: 2 })], days, [edited])).toEqual([1000, 990, 990]);
    expect(balances([payments(['2031-01-05'], { amount: -20 })], days, [edited])).toEqual([1000, 1000, 980]);
  });

  it('acts on top of a permanent change of the same bill', () => {
    const changes = [
      payments(['2031-02-05'], { amount: -1 }),
      permanent('2031-02-05', { amount: -100 }),
    ];
    expect(balances(changes, ['2031-01-05', '2031-02-05', '2031-03-05'], [rent])).toEqual([200, 199, 99]);
  });

  it('says that nothing is left once another change stops the bill', () => {
    const change = payments(['2031-03-05'], { amount: -1 });
    const { outcomes } = simulate([change, permanent('2031-02-05', { stop: true })]);
    expect(outcomes.get(change.id)?.gone).toBe('noPayments');
  });
});

describe('splits, transfers and investments', () => {
  const split = schedule(ids.rent, {
    isSplit: true,
    splits: [
      { id: 's1', transferAccountId: null, categoryId: 'c', amount: -600 },
      { id: 's2', transferAccountId: ids.savings, categoryId: null, amount: -200 },
    ] as never,
  });

  it('moves the category lines of a split and leaves its transfer line', () => {
    const changes = [payments(['2031-01-05'], { amount: -900 })];
    const { points } = buildMultiAccountForecast(
      [chequing, savings], simulate(changes, [split]).schedules, 'week', [ids.chequing, ids.savings], [], undefined, TODAY,
    );
    expect(points.at(-1)).toMatchObject({ balances: { [ids.chequing]: 100, [ids.savings]: 200 }, balance: 300 });
  });

  it('projects a permanent total of a split carrying a trade', () => {
    const trade = schedule(ids.rent, {
      isSplit: true,
      investmentForecastAmount: -810,
      splits: [{ id: 's1', kind: 'investment', investmentAction: 'BUY', amount: -800 }] as never,
    });
    expect(balances([], ['2031-01-05'], [trade])).toEqual([190]);
    expect(balances([permanent('2031-01-05', { amount: -500 })], ['2031-01-05'], [trade])).toEqual([500]);
  });

  it('reads an investment amount as what reaches the cash account', () => {
    const buy = schedule(ids.rent, {
      accountId: 'brokerage',
      isInvestment: true,
      investmentAction: 'BUY',
      amount: -100,
      investmentForecastExchangeRate: 1.5,
      settlementAccountId: ids.chequing,
    });
    const accounts = [chequing, account('brokerage', { accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE' })];
    const days = ['2031-01-05', '2031-01-08', '2031-02-05'];
    expect(balances([], days, [buy], accounts)).toEqual([850, 850, 700]);
    expect(balances([payments(['2031-01-05'], { amount: -10 })], days, [buy], accounts)).toEqual([990, 990, 840]);
    expect(balances([payments(['2031-01-05'], { shiftDays: 3 })], days, [buy], accounts)).toEqual([1000, 850, 700]);
    expect(balances([permanent('2031-01-05', { amount: -10 })], days, [buy], accounts)).toEqual([990, 990, 980]);
  });

  it('gives a trade moved to another day its new amount, and leaves one that states its own', () => {
    const trade = (edit: object) =>
      schedule(ids.rent, {
        accountId: 'brokerage', isInvestment: true, investmentAction: 'BUY', amount: -100, investmentForecastExchangeRate: 1,
        settlementAccountId: ids.chequing,
        futureOverrides: [override('2031-01-05', { overrideDate: '2031-01-08', investmentForecastAmount: -100, ...edit })],
      });
    const accounts = [chequing, account('brokerage', { accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE' })];
    const change = permanent('2031-01-05', { amount: -10 });
    const days = ['2031-01-05', '2031-01-08', '2031-02-05'];
    expect(balances([change], days, [trade({})], accounts)).toEqual([1000, 990, 980]);
    expect(balances([change], days, [trade({ investmentQuantity: 5 })], accounts)).toEqual([1000, 900, 890]);
    expect(simulate([change], [trade({ investmentQuantity: 5 })], accounts).outcomes.get(change.id)).toMatchObject({
      keptEdits: 1,
    });
  });

  it('makes a new transfer leave one account and reach the other', () => {
    const { points } = buildMultiAccountForecast(
      [chequing, savings],
      simulate([madeUp({ transferAccountId: ids.savings, amount: -50, date: '2031-01-02' })], []).schedules,
      'week', [ids.chequing, ids.savings], [], undefined, TODAY,
    );
    expect(points.at(-1)).toMatchObject({ balances: { [ids.chequing]: 950, [ids.savings]: 50 }, balance: 1000 });
  });

  it('repeats a new item for as many payments as it says', () => {
    expect(
      balances([madeUp({ frequency: 'WEEKLY', payments: 2, date: '2031-01-02' })], ['2031-01-02', '2031-01-09', '2031-01-16'], []),
    ).toEqual([500, 0, 0]);
  });
});

describe('a change with nothing to act on', () => {
  it.each<[string, ScheduledTransaction[], Account[], string]>([
    ['the bill is gone', [], [chequing], 'deleted'],
    ['the bill is inactive', [schedule(ids.rent, { isActive: false })], [chequing], 'inactive'],
    ['its account is closed', [rent], [account(ids.chequing, { isClosed: true })], 'accountClosed'],
    ['its payments are past', [schedule(ids.rent, { nextDueDate: '2031-06-05' })], [chequing], 'noPayments'],
  ])('is named when %s', (_name, schedules, accounts, reason) => {
    const change = payments(['2031-01-05'], { amount: -1 });
    const result = simulate([change], schedules, accounts);
    expect(result.outcomes.get(change.id)?.gone).toBe(reason);
    expect(result.schedules).toEqual(schedules);
    expect(result.changedScheduleIds.size).toBe(0);
  });

  it('is named for a new item whose account closed', () => {
    const { schedules, outcomes } = simulate([madeUp({ transferAccountId: 'elsewhere' })], []);
    expect(schedules).toEqual([]);
    expect(outcomes.get(ids.madeUp)?.gone).toBe('accountClosed');
  });

  it('counts a new item that is a schedule already once', () => {
    const applied = schedule(ids.madeUp, { amount: -500, frequency: 'ONCE' });
    expect(simulate([madeUp()], [applied]).schedules).toEqual([applied]);
  });
});
