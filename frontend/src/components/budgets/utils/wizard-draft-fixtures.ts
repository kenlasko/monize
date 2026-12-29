import type { WizardState } from '../BudgetWizard';

const statistics = {
  average: 400, median: 380, p25: 300, p75: 450, min: 0, max: 900, stdDev: 50,
  monthlyAmounts: [380, 0, 450.25], monthlyOccurrences: 3, isFixed: false,
  seasonalMonths: [12], suggested: 380,
};
const category = (categoryId: string, categoryName: string, isIncome = false) => ({
  ...statistics, categoryId, categoryName, isIncome, parentId: null,
});
const account = (accountId: string, accountName: string) => ({
  ...statistics, accountId, accountName, accountType: 'SAVINGS',
});

/** A wizard with every kind of choice made, for the draft's tests. */
export function fullWizardState(): WizardState {
  return {
    analysisMonths: 12,
    profile: 'AGGRESSIVE',
    strategy: 'BUCKET',
    analysisResult: {
      categories: [category('c-pay', 'Salary', true), category('c-food', 'Food'), category('c-fun', 'Fun')],
      rollups: [{ ...category('c-food', 'Food'), subcategoryIds: ['c-lunch'] }],
      transfers: [account('a-save', 'Savings'), account('a-old', 'Old Savings')],
      incomeTransfers: [account('a-reserve', 'Reserve')],
      estimatedMonthlyIncome: 5000,
      totalBudgeted: 380,
      totalTransfers: 380,
      projectedMonthlySavings: 4240,
      analysisWindow: { startDate: '2025-12-01', endDate: '2026-11-30', months: 12 },
    },
    analysisSkipped: false,
    analyzedOn: '2026-12-28',
    // Out of alphabetical order on purpose: the order is part of the draft.
    selectedCategories: new Map([
      ['c-pay', { categoryId: 'c-pay', amount: 5000, isIncome: true }],
      ['c-food', {
        categoryId: 'c-food', amount: 412.37, isIncome: false, includeSubcategories: true,
        rolloverType: 'MONTHLY', rolloverCap: 100, flexGroup: 'Living', notes: 'less takeaway',
        alertWarnPercent: 70, alertCriticalPercent: 90, bucketKey: 'b-1', sortOrder: 2, categoryGroup: 'NEED',
      }],
    ]),
    foldedCategoryIds: new Set(['c-food']),
    selectedTransfers: new Map([
      ['a-save', { transferAccountId: 'a-save', isTransfer: true, amount: 0, rolloverType: 'NONE' }],
    ]),
    selectedIncomeTransfers: new Map([
      ['a-reserve', { transferAccountId: 'a-reserve', isTransfer: true, isIncome: true, amount: 250 }],
    ]),
    buckets: [
      { key: 'b-1', name: 'Bills', targetType: 'PERCENT', targetValue: 50, carryOver: true, carryCap: null },
    ],
    bucketsPresetApplied: true,
    budgetName: 'Household 2027',
    budgetType: 'ANNUAL',
    periodStart: '2027-01-01',
    currencyCode: 'CAD',
    baseIncome: 5100.5,
    incomeLinked: false,
    defaultRolloverType: 'MONTHLY',
    alertWarnPercent: 70,
    alertCriticalPercent: 90,
    excludedAccountIds: ['a-business'],
    transfersInAsIncome: true,
    float: { amount: 150, rolloverType: 'MONTHLY' },
    isSubmitting: false,
  };
}
