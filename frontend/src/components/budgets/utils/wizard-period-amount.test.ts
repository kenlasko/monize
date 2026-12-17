import { describe, expect, it } from 'vitest';
import { monthlyToPeriodAmount, wizardLineForBudgetType } from './wizard-period-amount';

describe('wizard amounts per budget period (#2710 M-14)', () => {
  it('saves twelve months of a monthly suggestion on an annual budget', () => {
    expect(monthlyToPeriodAmount(250, 'ANNUAL')).toBe(3000);
    expect(monthlyToPeriodAmount(83.335, 'ANNUAL')).toBe(1000.02);
    expect(monthlyToPeriodAmount(250, 'MONTHLY')).toBe(250);
    expect(monthlyToPeriodAmount(250, 'PAY_PERIOD')).toBe(250);
  });

  it('scales money lines and leaves an income-linked expense percentage alone', () => {
    const expense = { categoryId: 'c', amount: 10, isIncome: false };
    const income = { categoryId: 'i', amount: 5000, isIncome: true };
    expect(wizardLineForBudgetType(expense, 'ANNUAL', true)).toBe(expense);
    expect(wizardLineForBudgetType(income, 'ANNUAL', true).amount).toBe(60000);
    expect(wizardLineForBudgetType(expense, 'ANNUAL', false).amount).toBe(120);
    expect(wizardLineForBudgetType(expense, 'MONTHLY', false)).toBe(expense);
  });
});
