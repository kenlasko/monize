import { describe, it, expect } from 'vitest';
import { foldCategory, unfoldCategory, wizardCategoryRows } from './wizard-rollups';
import type { ApplyBudgetCategoryData, CategoryAnalysis, CategoryRollupAnalysis } from '@/types/budget';

// Gifts (own history) > Charity, Gifts > Family (no history) > Birthdays; Groceries alone.
const row = (categoryId: string, parentId: string | null, suggested: number): CategoryAnalysis => ({
  categoryId,
  categoryName: categoryId,
  isIncome: false,
  categoryType: 'expense',
  average: suggested,
  median: suggested,
  p25: suggested,
  p75: suggested,
  min: 0,
  max: suggested,
  stdDev: 0,
  monthlyAmounts: [suggested],
  monthlyOccurrences: 1,
  isFixed: false,
  seasonalMonths: [],
  suggested,
  parentId,
});
const rollup = (categoryId: string, parentId: string | null, suggested: number, subcategoryIds: string[]): CategoryRollupAnalysis => ({
  ...row(categoryId, parentId, suggested),
  subcategoryIds,
});

const ANALYSIS = {
  categories: [
    row('gifts', null, 10),
    row('charity', 'gifts', 50),
    row('birthdays', 'family', 120),
    row('groceries', null, 400),
  ],
  rollups: [
    rollup('gifts', null, 180, ['charity', 'birthdays']),
    rollup('family', 'gifts', 120, ['birthdays']),
  ],
};

const lineFor = (r: CategoryAnalysis): ApplyBudgetCategoryData => ({
  categoryId: r.categoryId,
  amount: r.suggested,
  isIncome: r.isIncome,
  rolloverType: 'NONE',
});
const ids = (rows: { categoryId: string }[]) => rows.map((r) => r.categoryId).sort();
const allSelected = () => new Map(ANALYSIS.categories.map((r) => [r.categoryId, lineFor(r)]));

describe('wizardCategoryRows (issue #2910)', () => {
  it('lists the analysed categories while nothing is folded', () => {
    expect(wizardCategoryRows(ANALYSIS)).toBe(ANALYSIS.categories);
    expect(wizardCategoryRows(null)).toEqual([]);
  });

  it('replaces a folded parent and everything below it with its roll-up', () => {
    const rows = wizardCategoryRows(ANALYSIS, new Set(['gifts']));
    expect(ids(rows)).toEqual(['gifts', 'groceries']);
    expect(rows.find((r) => r.categoryId === 'gifts')).toMatchObject({ suggested: 180, includesSubcategories: true });
  });

  it('folds a parent with no history of its own', () => {
    expect(ids(wizardCategoryRows(ANALYSIS, new Set(['family'])))).toEqual(['charity', 'family', 'gifts', 'groceries']);
  });

  it('lets an outer fold cover an inner one', () => {
    expect(ids(wizardCategoryRows(ANALYSIS, new Set(['family', 'gifts'])))).toEqual(['gifts', 'groceries']);
  });
});

describe('foldCategory / unfoldCategory (issue #2910)', () => {
  it('selects the roll-up with the switch on and drops the lines below it', () => {
    const selected = allSelected();
    selected.set('gifts', { ...lineFor(ANALYSIS.categories[0]), categoryGroup: 'WANT' });

    const next = foldCategory(ANALYSIS, new Set(), selected, 'gifts', lineFor);

    expect([...next.foldedCategoryIds]).toEqual(['gifts']);
    expect([...next.selectedCategories.keys()].sort()).toEqual(['gifts', 'groceries']);
    expect(next.selectedCategories.get('gifts')).toEqual({
      categoryId: 'gifts',
      amount: 180,
      isIncome: false,
      rolloverType: 'NONE',
      categoryGroup: 'WANT',
      includeSubcategories: true,
    });
  });

  it('drops an inner fold the outer one covers', () => {
    const inner = foldCategory(ANALYSIS, new Set(), allSelected(), 'family', lineFor);
    const outer = foldCategory(ANALYSIS, inner.foldedCategoryIds, inner.selectedCategories, 'gifts', lineFor);

    expect([...outer.foldedCategoryIds]).toEqual(['gifts']);
    expect([...outer.selectedCategories.keys()].sort()).toEqual(['gifts', 'groceries']);
  });

  it('leaves everything as it was for a category with no roll-up', () => {
    const selected = allSelected();
    const next = foldCategory(ANALYSIS, new Set(), selected, 'groceries', lineFor);
    expect(next.selectedCategories).toEqual(selected);
    expect(next.foldedCategoryIds.size).toBe(0);
  });

  it('brings the covered rows back selected, the parent on its own history', () => {
    const folded = foldCategory(ANALYSIS, new Set(), allSelected(), 'gifts', lineFor);
    const next = unfoldCategory(ANALYSIS, folded.foldedCategoryIds, folded.selectedCategories, 'gifts', lineFor);

    expect(next.foldedCategoryIds.size).toBe(0);
    expect([...next.selectedCategories.keys()].sort()).toEqual(['birthdays', 'charity', 'gifts', 'groceries']);
    expect(next.selectedCategories.get('gifts')).toEqual(lineFor(ANALYSIS.categories[0]));
  });

  it('keeps a row the fresh selection would leave out unselected', () => {
    const folded = foldCategory(ANALYSIS, new Set(), allSelected(), 'gifts', lineFor);
    const next = unfoldCategory(
      ANALYSIS,
      folded.foldedCategoryIds,
      folded.selectedCategories,
      'gifts',
      (r) => (r.categoryId === 'charity' ? null : lineFor(r)),
    );
    expect(next.selectedCategories.has('charity')).toBe(false);
  });
});
