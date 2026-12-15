import { describe, expect, it } from 'vitest';
import { limitSummaryFixture, summaryFixture } from '@/test/retirement-plan-fixtures';
import type { RetirementPlanSummary } from '@/types/retirement-plan';
import { isOverLimit, planYearHasWarning } from './retirement-plan-warnings';

const noneUnmatched = { count: 0, total: 0, knownTotal: 0, missingCurrencies: [] };
const year = (over: Partial<RetirementPlanSummary> = {}) =>
  summaryFixture({ unmatchedTransfersIn: noneUnmatched, ...over });
const kind = summaryFixture().kinds[0];

describe('planYearHasWarning', () => {
  it('is false for a year with room left and nothing missing, and for a plan with no limits', () => {
    expect(planYearHasWarning(year())).toBe(false);
    expect(planYearHasWarning(year({ limits: [] }))).toBe(false);
  });

  it('is false when the room is used exactly, or is zero with nothing used', () => {
    expect(planYearHasWarning(year({ limits: [limitSummaryFixture({ room: 9900, used: 9900, remaining: 0 })] }))).toBe(false);
    expect(
      planYearHasWarning(year({ limits: [limitSummaryFixture({ amount: 0, room: 0, used: 0, knownUsed: 0, remaining: 0 })] })),
    ).toBe(false);
  });

  it('is false for a limit exceeded: the bar already says so', () => {
    expect(
      planYearHasWarning(year({ limits: [limitSummaryFixture({ used: 20000, knownUsed: 20000, remaining: -1600 })] })),
    ).toBe(false);
  });

  it.each<[string, Partial<RetirementPlanSummary>]>([
    ['transfers in not counted', { unmatchedTransfersIn: { ...noneUnmatched, count: 1, total: 50, knownTotal: 50 } }],
    ['a limit with no figure', { limits: [limitSummaryFixture({ amount: null, room: null, remaining: null })] }],
    [
      'a second limit only',
      { limits: [limitSummaryFixture(), limitSummaryFixture({ limitId: 'lim-2', amount: null, room: null, remaining: null })] },
    ],
    [
      'a limit with a missing rate',
      { limits: [limitSummaryFixture({ used: null, knownUsed: 3000, remaining: null, missingCurrencies: ['USD'] })] },
    ],
    ['a kind with a missing rate', { kinds: [{ ...kind, total: null, knownTotal: 10, missingCurrencies: ['USD'] }] }],
    ['a kind with nothing to match on', { kinds: [{ ...kind, tracked: false, total: 0, knownTotal: 0 }] }],
  ])('is true for %s', (_name, over) => {
    expect(planYearHasWarning(year(over))).toBe(true);
  });
});

describe('isOverLimit', () => {
  it('reads the converted part when the whole is unknown, and is false with no known room', () => {
    const partial = { used: null, remaining: null, missingCurrencies: ['USD'] };
    expect(isOverLimit(limitSummaryFixture({ ...partial, knownUsed: 19000 }))).toBe(true);
    expect(isOverLimit(limitSummaryFixture({ ...partial, knownUsed: 3000 }))).toBe(false);
    expect(isOverLimit(limitSummaryFixture({ amount: null, room: null, remaining: null, knownUsed: 19000 }))).toBe(false);
  });
});
