import { describe, expect, it } from 'vitest';
import { getForecastSummary } from '@/lib/forecast';
import { belowZeroForecast } from '@/lib/forecast-below-zero';
import { projectForecast } from '@/lib/forecast-projection';
import {
  account, chequing, ids, madeUp, pay, payments, permanent, rent, savings, schedule, TODAY,
} from '@/test/what-if/fixtures';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import type { WhatIfChange } from './plan';
import { buildWhatIfScenario, whatIfNotices, type WhatIfBaseline } from './scenario';

/** A chart of `accountIds` over `schedules`, built as `useCashFlowForecast` builds it. */
function chartOf(
  schedules: ScheduledTransaction[],
  accounts: Account[] = [chequing, savings],
  accountIds: string[] = [ids.chequing],
  period: 'month' | '90days' = '90days',
): WhatIfBaseline {
  const inputs = {
    accounts, accountIds, period, futureTransactions: [], convert: undefined, today: TODAY, loanProjections: new Map(),
  };
  const project = (of: ScheduledTransaction[]) => projectForecast(inputs, of);
  const projectBelowZero = (of: ScheduledTransaction[]) => belowZeroForecast(accounts, of, period, [], TODAY);
  const { points } = project(schedules);
  return {
    points,
    chartCurrency: 'USD',
    orderedAccountIds: accountIds,
    summary: getForecastSummary(points, 'USD'),
    belowZero: projectBelowZero(schedules),
    project,
    projectBelowZero,
  };
}

const scenarioOf = (
  changes: WhatIfChange[],
  { schedules = [rent, pay], accounts = [chequing, savings], accountIds = [ids.chequing], period = '90days' as const } = {} as {
    schedules?: ScheduledTransaction[]; accounts?: Account[]; accountIds?: string[]; period?: 'month' | '90days';
  },
) => {
  const chart = chartOf(schedules, accounts, accountIds, period);
  const scenario = buildWhatIfScenario(schedules, accounts, changes, chart);
  return scenario && { ...scenario, notices: whatIfNotices(schedules, accounts, changes, chart) };
};

describe('buildWhatIfScenario', () => {
  it('is nothing at all while no change is switched on', () => {
    expect(scenarioOf([])).toBeNull();
    expect(whatIfNotices([rent], [chequing], [], chartOf([rent])).size).toBe(0);
    expect(scenarioOf([payments(['2031-01-05'], { skip: true, enabled: false })])).toBeNull();
  });

  it('compares both lines and names the account the scenario takes below zero', () => {
    const scenario = scenarioOf([payments(['2031-01-05'], { amount: -1150 })]);
    expect(scenario?.withheld).toBeNull();
    expect(scenario?.overlay).toMatchObject({
      baseline: { starting: 1000, lowest: 200, lowestDate: '2031-01-05' },
      scenario: { starting: 1000, lowest: -150, lowestDate: '2031-01-05' },
    });
    expect(scenario?.overlay?.points.find((p) => p.date === '2031-01-05')).toMatchObject({
      baseline: 200, scenario: -150, difference: -350,
    });
    expect(scenario?.belowZero.added).toMatchObject([
      { accountId: ids.chequing, date: '2031-01-05', lowestBalance: -150 },
    ]);
    expect(scenario?.notices.size).toBe(0);
  });

  it('checks every spendable account, whatever the chart shows', () => {
    const scenario = scenarioOf([payments(['2031-01-05'], { amount: -1150 })], { accountIds: [ids.savings] });
    expect(scenario?.belowZero.added.map((a) => a.accountId)).toEqual([ids.chequing]);
    expect(scenario?.notices.get(ids.payments)).toEqual({ kind: 'noEffect' });
  });

  it('draws a payment brought into the period from after it', () => {
    const later = schedule(ids.rent, { nextDueDate: '2031-02-05' });
    const poor = account(ids.chequing, { currentBalance: 500 });
    const scenario = scenarioOf([payments(['2031-02-05'], { shiftDays: -20 })], {
      schedules: [later], accounts: [poor, savings], period: 'month',
    });
    expect(scenario?.notices.size).toBe(0);
    expect(scenario?.belowZero.added).toMatchObject([{ accountId: ids.chequing, date: '2031-01-16', lowestBalance: -300 }]);
  });

  it('knows a change that shows only beside another one', () => {
    const plan = [permanent('2031-01-05', { amount: -1000 }), payments(['2031-02-05'], { amount: -800 })];
    expect(scenarioOf(plan)?.notices.size).toBe(0);
    const weekly = [permanent('2031-01-05', { frequency: 'WEEKLY' }), payments(['2031-01-12'], { skip: true })];
    expect(scenarioOf(weekly)?.notices.size).toBe(0);
    // Kept at an amount the plan gives it anyway, it does nothing.
    const idle = [permanent('2031-01-05', { amount: -1000 }), payments(['2031-02-05'], { amount: -1000 })];
    expect([...(scenarioOf(idle)?.notices ?? [])]).toEqual([[ids.payments, { kind: 'noEffect' }]]);
  });

  it('reports a shortfall it solves', () => {
    const poor = account(ids.chequing, { currentBalance: 700 });
    const scenario = scenarioOf([payments(['2031-01-05'], { shiftDays: 20 })], { accounts: [poor, savings] });
    expect(scenario?.belowZero.solved).toMatchObject([{ accountId: ids.chequing }]);
  });

  it('says that a change comes after the period shown', () => {
    const scenario = scenarioOf([permanent('2031-03-05', { amount: -1 })], { period: 'month' });
    expect(scenario?.notices.get(ids.permanent)).toEqual({ kind: 'laterThanPeriod' });
    expect(scenario?.overlay?.points.every((p) => p.difference === 0)).toBe(true);
  });

  describe('is withheld', () => {
    const loan = account('loan', { accountType: 'LOAN', currentBalance: -5000 });
    const loanBill = schedule(ids.rent, {
      isSplit: true,
      splits: [
        { id: 's1', transferAccountId: 'loan', categoryId: null, amount: -700 },
        { id: 's2', transferAccountId: null, categoryId: 'interest', amount: -100 },
      ] as never,
    });

    it('for a changed payment of a loan on the chart, and not for the account that pays it', () => {
      const change = payments(['2031-01-05'], { amount: -900 });
      const accounts = [chequing, loan];
      const onLoan = buildWhatIfScenario([loanBill], accounts, [change], {
        ...chartOf([loanBill], accounts, [ids.chequing]),
        orderedAccountIds: ['loan'],
      });
      expect(onLoan).toMatchObject({ overlay: null, withheld: { reason: 'loan', names: ['Rent'] } });
      expect(scenarioOf([change], { schedules: [loanBill], accounts })?.withheld).toBeNull();
    });

    it('when a made-up transfer lands in another currency', () => {
      const euros = account('euros', { currencyCode: 'EUR' });
      const scenario = scenarioOf([madeUp({ transferAccountId: 'euros' })], {
        accounts: [chequing, euros], accountIds: ['euros'],
      });
      expect(scenario).toMatchObject({ overlay: null, withheld: { reason: 'crossCurrency', names: ['Roof'] } });
    });

    it('for a change that brings in a bill of unknown amount', () => {
      const power = schedule('power', {
        name: 'Power', nextDueDate: '2031-06-05', amountIsEstimated: true,
        amountEstimate: { status: 'insufficient_history', months: {} } as never,
      });
      const sooner = { ...payments(['2031-06-05'], { shiftDays: -100 }), scheduleId: 'power' };
      expect(scenarioOf([sooner], { schedules: [rent, power] })).toMatchObject({
        overlay: null, withheld: { reason: 'unknownAmounts', names: ['Power'] },
      });
    });

    it('when the chart has nothing to compare with', () => {
      const unknown = schedule('power', {
        name: 'Power', amountIsEstimated: true, amountEstimate: { status: 'insufficient_history', months: {} } as never,
      });
      expect(scenarioOf([payments(['2031-01-05'], { skip: true })], { schedules: [rent, unknown] })).toMatchObject({
        overlay: null, withheld: { reason: 'baseline' },
      });
    });
  });
});
