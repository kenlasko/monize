import { describe, expect, it } from 'vitest';
import { capDeductionLines, categoryLines, deductedByLines, foreignTransferTargets } from './payroll-deduction-lines';

describe('categoryLines', () => {
  it('keeps the category\'s own lines in order, and no transfer or investment', () => {
    const lines = [
      { categoryId: 'gross', amount: 2500 },
      { id: 'one', categoryId: 'ei', amount: -64 },
      { categoryId: 'ei', transferAccountId: 'a2', transferAccount: { currencyCode: 'USD' }, amount: -500 },
      { categoryId: 'ei', transferAccountId: 'a3', transferAccount: { currencyCode: 'CAD' }, amount: -70 },
      { categoryId: 'ei', investmentAction: 'BUY', amount: -200 },
      { id: 'two', categoryId: 'ei', amount: 10 },
    ];
    expect(categoryLines(lines, 'ei')).toEqual([{ id: 'one', amount: -64 }, { id: 'two', amount: 10 }]);
    // The CAD one's other side cancels it in the year-to-date.
    expect(foreignTransferTargets(lines, 'ei', 'CAD')).toEqual(['a2']);
  });
});

describe('deductedByLines', () => {
  it.each([
    [[], null],
    [[0, 20], null],
    [[-64], 64],
    [[-64, -10], 74],
    [[-0.1, -0.2], 0.3],
    [[-100, 30, -50], 120],
    [[-50, 80], 0],
  ])('%j deduct %s', (amounts, expected) => {
    expect(deductedByLines(amounts, 4)).toBe(expected);
  });
});

// The posting's walk over the same lines (`applyPayrollDeductionCaps`).
describe('capDeductionLines', () => {
  it.each([
    [[-64], 1000, [-64]],
    [[-64], 53.48, [-53.48]],
    [[-64], 0, [0]],
    [[-64], -5, [0]],
    [[-300, -50], 1000, [-300, -50]],
    [[-300, -50], 320, [-300, -20]],
    [[-300, -50], 300, [-300, 0]],
    [[-300, -50], 0, [0, 0]],
    [[0, -50], 0, [0, 0]],
    [[-50, -300], 320, [-20, -300]],
    [[20, -50], 0, [20, -20]],
    [[-50, 20], 0, [-20, 20]],
    [[-100, 30, -50], 90, [-100, 30, -20]],
  ])('%j with %s left become %j', (amounts, room, expected) => {
    expect(capDeductionLines(amounts, room, 4)).toEqual(expected);
  });
});
