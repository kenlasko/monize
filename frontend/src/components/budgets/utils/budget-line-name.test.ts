import { describe, it, expect } from 'vitest';
import { budgetLineName, withFloatLineName } from './budget-line-name';
import type { BudgetCategory, CategoryBreakdown } from '@/types/budget';

const labels = {
  transfersFrom: (name: string) => `Transfers from ${name}`,
  unknown: 'Unknown',
  float: 'Float (translated)',
};

const line = (overrides: Partial<BudgetCategory>) =>
  ({
    isTransfer: false,
    isIncome: false,
    transferAccount: null,
    category: null,
    ...overrides,
  }) as BudgetCategory;

describe('budgetLineName', () => {
  const hisa = { id: 'a-1', name: 'HISA', accountType: 'SAVINGS' };

  it('names a transfer income line after its source', () => {
    expect(
      budgetLineName(line({ isTransfer: true, isIncome: true, transferAccount: hisa }), labels),
    ).toBe('Transfers from HISA');
  });

  it('names a savings transfer line by its account', () => {
    expect(budgetLineName(line({ isTransfer: true, transferAccount: hisa }), labels)).toBe('HISA');
  });

  it('names a category with its parent', () => {
    expect(
      budgetLineName(
        line({
          category: {
            id: 'c-1',
            name: 'Restaurants',
            categoryType: 'expense',
            parent: { id: 'c-0', name: 'Food' },
          },
        }),
        labels,
      ),
    ).toBe('Food: Restaurants');
    expect(
      budgetLineName(line({ category: { id: 'c-2', name: 'Salary', categoryType: 'income' } }), labels),
    ).toBe('Salary');
  });

  it('names the float line by its translated name, never as unknown', () => {
    expect(budgetLineName(line({ isFloat: true }), labels)).toBe('Float (translated)');
  });

  it('falls back when the line has neither', () => {
    expect(budgetLineName(line({ isTransfer: true }), labels)).toBe('Unknown');
  });
});

describe('withFloatLineName', () => {
  const row = (overrides: Partial<CategoryBreakdown>) =>
    ({ budgetCategoryId: 'bc', categoryName: 'Groceries', ...overrides }) as CategoryBreakdown;

  it('renames only the float line and keeps every figure', () => {
    const lines = [
      row({ budgetCategoryId: 'g', spent: 560 }),
      row({ budgetCategoryId: 'f', categoryName: 'Float', isFloat: true, spent: 780 }),
    ];
    const named = withFloatLineName(lines, 'Flotteur');
    expect(named[0]).toBe(lines[0]);
    expect(named[1]).toEqual({ ...lines[1], categoryName: 'Flotteur' });
    expect(lines[1].categoryName).toBe('Float');
  });
});
