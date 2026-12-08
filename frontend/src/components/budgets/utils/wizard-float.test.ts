import { describe, expect, it } from 'vitest';
import type { ApplyBudgetCategoryData, CategoryAnalysis, GenerateBudgetResponse } from '@/types/budget';
import { floatAmountAsPercent, suggestedFloatAmount } from './wizard-float';

const row = (
  categoryId: string,
  average: number,
  overrides: Partial<CategoryAnalysis> = {},
): CategoryAnalysis => ({
  categoryId,
  categoryName: categoryId,
  isIncome: false,
  categoryType: 'expense',
  average,
  median: average,
  p25: 0,
  p75: 0,
  min: 0,
  max: 0,
  stdDev: 0,
  monthlyAmounts: [],
  monthlyOccurrences: 0,
  isFixed: false,
  seasonalMonths: [],
  suggested: average,
  ...overrides,
});

const analysis = (
  overrides: Partial<GenerateBudgetResponse> = {},
): Pick<GenerateBudgetResponse, 'categories' | 'rollups' | 'uncategorizedOutflows'> => ({
  categories: [
    row('groceries', 500),
    row('restaurants', 120.25),
    row('clothing', 80.5),
    row('gifts', 10, { parentId: null }),
    row('charity', 40, { parentId: 'gifts' }),
    row('salary', 4000, { isIncome: true, categoryType: 'income' }),
    row('savings', 300, { categoryType: 'transfer' }),
  ],
  rollups: [{ ...row('gifts', 50), subcategoryIds: ['charity'] }],
  uncategorizedOutflows: { average: 30, median: 25, monthlyAmounts: [25, 35] },
  ...overrides,
});

const selected = (
  ...lines: Array<[string, Partial<ApplyBudgetCategoryData>?]>
): Map<string, ApplyBudgetCategoryData> =>
  new Map(lines.map(([id, extra]) => [id, { categoryId: id, amount: 1, ...extra }]));

describe('suggestedFloatAmount', () => {
  it('sums the unselected Expense categories and the uncategorized outflows', () => {
    // Restaurants 120.25, Clothing 80.50, Gifts 10, Charity 40, uncategorized 30.
    expect(suggestedFloatAmount(analysis(), selected(['groceries'], ['salary']), 'USD')).toBe(280.75);
  });

  it('leaves out what a selected roll-up line counts', () => {
    expect(
      suggestedFloatAmount(
        analysis(),
        selected(['groceries'], ['gifts', { includeSubcategories: true }]),
        'USD',
      ),
    ).toBe(230.75);
  });

  it('keeps a subcategory a selected parent line does not include', () => {
    expect(suggestedFloatAmount(analysis(), selected(['groceries'], ['gifts']), 'USD')).toBe(270.75);
  });

  it('never counts an Income or a Transfer category', () => {
    expect(
      suggestedFloatAmount(
        analysis(),
        selected(['groceries'], ['restaurants'], ['clothing'], ['gifts'], ['charity']),
        'USD',
      ),
    ).toBe(30);
  });

  it("nets a category's refunds, as the float does, and never suggests below zero", () => {
    const netted = analysis({
      categories: [
        row('clothing', 300, { netAverage: 200 }),
        row('returns', 60, { netAverage: -60 }),
      ],
      rollups: [],
    });
    expect(suggestedFloatAmount(netted, selected(), 'USD')).toBe(170);
    expect(
      suggestedFloatAmount(
        analysis({
          categories: [row('returns', 500, { netAverage: -500 })],
          rollups: [],
        }),
        selected(),
        'USD',
      ),
    ).toBe(0);
  });

  it('rounds to the currency places', () => {
    expect(
      suggestedFloatAmount(
        analysis({ uncategorizedOutflows: { average: 33.3333, median: 0, monthlyAmounts: [] } }),
        selected(['groceries'], ['restaurants'], ['clothing'], ['gifts'], ['charity']),
        'USD',
      ),
    ).toBe(33.33);
  });

  it('suggests nothing without a history', () => {
    expect(suggestedFloatAmount(null, selected(), 'USD')).toBeNull();
    expect(
      suggestedFloatAmount(analysis({ uncategorizedOutflows: undefined }), selected(), 'USD'),
    ).toBeNull();
  });
});

describe('floatAmountAsPercent', () => {
  it('takes a percentage of the base income at two places', () => {
    expect(floatAmountAsPercent(280.75, 5000)).toBe(5.62);
  });

  it('has no percentage without an income', () => {
    expect(floatAmountAsPercent(280.75, null)).toBeNull();
    expect(floatAmountAsPercent(280.75, 0)).toBeNull();
  });
});
