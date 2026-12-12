import { describe, it, expect } from 'vitest';
import { transferCategoryIds, wizardDefaultGroup, wizardEffectiveGroup, wizardPlannedTotals, wizardStartGroupField } from './wizard-totals';
import type { ApplyBudgetCategoryData } from '@/types/budget';

const line = (data: ApplyBudgetCategoryData): [string, ApplyBudgetCategoryData] => [
  data.categoryId ?? data.transferAccountId ?? '',
  data,
];

describe('wizardPlannedTotals', () => {
  // docs/specs/transfer-categories.md section 6.5's planned lines.
  const selectedCategories = new Map([
    line({ categoryId: 'salary', amount: 5000, isIncome: true }),
    line({ categoryId: 'groceries', amount: 600, isIncome: false }),
    line({ categoryId: 'mortgage', amount: 1600, isIncome: false }),
    line({ categoryId: 'savings-contributions', amount: 500, isIncome: false }),
    line({ categoryId: 'reserve-draws', amount: 400, isIncome: true }),
  ]);
  const selectedTransfers = new Map([
    line({ transferAccountId: 'hisa', isTransfer: true, amount: 300 }),
  ]);
  const selectedIncomeTransfers = new Map([
    line({ transferAccountId: 'reserve', isTransfer: true, isIncome: true, amount: 1000 }),
  ]);
  const ids = transferCategoryIds([
    { categoryId: 'salary', categoryType: 'income' },
    { categoryId: 'groceries', categoryType: 'expense' },
    { categoryId: 'savings-contributions', categoryType: 'transfer' },
    { categoryId: 'reserve-draws', categoryType: 'transfer' },
    { categoryId: 'mortgage' },
  ]);

  it('files a Transfer category\'s lines with the transfers and the funding', () => {
    expect(
      wizardPlannedTotals({
        selectedCategories,
        selectedTransfers,
        selectedIncomeTransfers,
        transferCategoryIds: ids,
      }),
    ).toEqual({
      categoryIncome: 5000,
      transferFunding: 1400,
      totalIncome: 6400,
      totalExpenses: 2200,
      totalTransfers: 800,
      net: 3400,
    });
  });

  it('keeps every figure of a plan with no Transfer category', () => {
    expect(
      wizardPlannedTotals({
        selectedCategories,
        selectedTransfers,
        selectedIncomeTransfers,
        transferCategoryIds: new Set(),
      }),
    ).toEqual({
      categoryIncome: 5400,
      transferFunding: 1000,
      totalIncome: 6400,
      totalExpenses: 2700,
      totalTransfers: 300,
      net: 3400,
    });
  });

  it('counts the float with the expenses, and only when there is one', () => {
    const totals = wizardPlannedTotals({
      selectedCategories,
      selectedTransfers,
      selectedIncomeTransfers,
      transferCategoryIds: ids,
      floatAmount: 1000,
    });
    expect(totals.totalExpenses).toBe(3200);
    expect(totals.net).toBe(2400);
  });
});

describe('wizardDefaultGroup', () => {
  it('starts a Transfer category\'s line as a saving and every other as a need', () => {
    expect(wizardDefaultGroup({ categoryType: 'transfer' })).toBe('SAVING');
    expect(wizardDefaultGroup({ categoryType: 'expense' })).toBe('NEED');
    expect(wizardDefaultGroup({})).toBe('NEED');
  });
});

describe('inherited groups', () => {
  it('starts a marked category on Inherit and any other on its default group', () => {
    expect(wizardStartGroupField({ categoryType: 'expense', effectiveCategoryGroup: 'WANT' })).toEqual({});
    expect(wizardStartGroupField({ categoryType: 'expense', effectiveCategoryGroup: null })).toEqual({
      categoryGroup: 'NEED',
    });
  });

  it('counts a line under its own group, else the inherited one, else the default', () => {
    const cat = { categoryType: 'expense' as const, effectiveCategoryGroup: 'SAVING' as const };
    expect(wizardEffectiveGroup({}, cat)).toBe('SAVING');
    expect(wizardEffectiveGroup({ categoryGroup: 'WANT' }, cat)).toBe('WANT');
    expect(wizardEffectiveGroup({}, { categoryType: 'expense' })).toBe('NEED');
  });
});
