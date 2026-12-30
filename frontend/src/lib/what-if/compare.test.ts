import { describe, expect, it } from 'vitest';
import type { ForecastDataPoint } from '@/lib/forecast';
import type { BelowZeroAccount, BelowZeroForecast } from '@/lib/forecast-below-zero';
import { madeUp, payments, permanent } from '@/test/what-if/fixtures';
import { changeNotice, compareBelowZero, forecastMarks, mergeForecasts } from './compare';
import type { WhatIfOutcome } from './simulate';

const point = (date: string, balance: number): ForecastDataPoint => ({ date, balance, transactions: [] }) as ForecastDataPoint;

describe('mergeForecasts', () => {
  it('carries each line over the days only the other one names', () => {
    const merged = mergeForecasts(
      [point('2031-01-01', 100), point('2031-01-05', 50), point('2031-01-31', 50)],
      [point('2031-01-01', 100), point('2031-01-09', 20.1), point('2031-01-31', 20.1)],
      'USD',
    );
    expect(merged.map((p) => [p.date, p.baseline, p.scenario, p.difference])).toEqual([
      ['2031-01-01', 100, 100, 0],
      ['2031-01-05', 50, 100, 50],
      ['2031-01-09', 50, 20.1, -29.9],
      ['2031-01-31', 50, 20.1, -29.9],
    ]);
  });

  it('draws nothing over a line that is withheld', () => {
    expect(mergeForecasts([], [point('2031-01-01', 1)], 'USD')).toEqual([]);
    expect(mergeForecasts([point('2031-01-01', 1)], [], 'USD')).toEqual([]);
  });
});

describe('forecastMarks', () => {
  it('names the first day of the lowest balance', () => {
    expect(forecastMarks([point('2031-01-01', 5), point('2031-01-02', -1), point('2031-01-03', -1)], 5)).toEqual({
      starting: 5, ending: -1, lowest: -1, lowestDate: '2031-01-02',
    });
  });

  it('has no day when the period opens on its lowest', () => {
    expect(forecastMarks([point('2031-01-01', 9)], 5)).toEqual({ starting: 5, ending: 9, lowest: 5, lowestDate: null });
  });
});

const below = (accountId: string, lowestBalance: number) =>
  ({ accountId, name: accountId, lowestBalance }) as BelowZeroAccount;
const accountsBelow = (accounts: BelowZeroAccount[], unchecked: string[] = []): BelowZeroForecast => ({
  below: accounts,
  unchecked: unchecked.map((accountId) => ({ accountId, name: accountId, causes: [] })),
});

describe('compareBelowZero', () => {
  it('tells new, deeper, unchanged and solved shortfalls apart', () => {
    const result = compareBelowZero(
      accountsBelow([below('deeper', -10), below('same', -10), below('better', -10), below('solved', -10)]),
      accountsBelow([below('new', -1), below('deeper', -11), below('same', -10), below('better', -9)]),
    );
    expect(result).toEqual({
      added: [below('new', -1)],
      worse: [{ account: below('deeper', -11), lowestBefore: -10 }],
      still: [below('same', -10), below('better', -9)],
      solved: [below('solved', -10)],
      unchecked: [],
      clear: false,
    });
  });

  it('calls a shortfall neither new nor solved when the other side is unknown', () => {
    expect(compareBelowZero(accountsBelow([], ['a']), accountsBelow([below('a', -1)]))).toMatchObject({
      added: [], still: [below('a', -1)],
    });
    expect(compareBelowZero(accountsBelow([below('a', -1)]), accountsBelow([], ['a']))).toMatchObject({
      solved: [], unchecked: [{ accountId: 'a' }], clear: false,
    });
  });

  it('is clear only when every account was checked', () => {
    expect(compareBelowZero(accountsBelow([]), accountsBelow([])).clear).toBe(true);
    expect(compareBelowZero(accountsBelow([]), accountsBelow([], ['a'])).clear).toBe(false);
  });
});

describe('changeNotice', () => {
  const outcome = (fields: Partial<WhatIfOutcome>): WhatIfOutcome => ({
    gone: null, slots: [], missing: 0, from: null, fromNext: false, keptEdits: 0, heldEarlier: 0, droppedEdits: 0, ...fields,
  });
  const change = payments(['2031-01-05']);

  it.each([
    ['has nothing left', change, outcome({ gone: 'inactive' }), false, { kind: 'gone', reason: 'inactive' }],
    ['lost some payments', change, outcome({ missing: 2, slots: ['2031-02-05'] }), true, { kind: 'someGone', count: 2 }],
    ['starts after the period', change, outcome({ slots: ['2031-03-05'] }), false, { kind: 'laterThanPeriod' }],
    ['starts for good after it', permanent('2031-03-05'), outcome({ from: '2031-03-05' }), false, { kind: 'laterThanPeriod' }],
    [
      'is brought into the period, on accounts not shown', payments(['2031-02-05'], { shiftDays: -20 }),
      outcome({ slots: ['2031-02-05'] }), false, { kind: 'noEffect' },
    ],
    [
      'starts for good within it, on accounts not shown', permanent('2031-02-05', { firstDate: '2031-01-20' }),
      outcome({ from: '2031-02-05' }), false, { kind: 'noEffect' },
    ],
    ['is on accounts not shown', madeUp(), outcome({ slots: ['2031-01-02'] }), false, { kind: 'noEffect' }],
    ['moves the chart', change, outcome({ slots: ['2031-01-05'] }), true, null],
    ['cannot be told', change, outcome({ slots: ['2031-01-05'] }), null, null],
    ['is switched off', change, undefined, null, null],
  ] as const)('of a change that %s', (_name, subject, of, moves, expected) => {
    expect(changeNotice(subject, of, moves, '2031-01-31')).toEqual(expected);
  });
});
