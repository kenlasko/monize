import { describe, expect, it } from 'vitest';
import { dropUnchosenMissingRows, missingReferences, removeStaleLine, staleLines } from './wizard-draft-references';
import type { CategoryType } from '@/lib/category-type';
import { fullWizardState } from './wizard-draft-fixtures';

const categories = ['c-pay', 'c-food', 'c-fun'].map((id) => ({
  id,
  categoryType: id === 'c-pay' ? ('income' as const) : ('expense' as const),
}));
const accounts = ['a-save', 'a-old', 'a-reserve', 'a-business'].map((id) => ({ id, isClosed: false }));

describe('what a resumed draft names that is gone', () => {
  it('is nothing while everything is still there', () => {
    const missing = missingReferences(fullWizardState(), categories, accounts);
    expect(staleLines(fullWizardState(), missing)).toEqual([]);
    expect(dropUnchosenMissingRows(fullWizardState(), missing)).toEqual(fullWizardState());
  });

  it('is named with its amount, and why', () => {
    const missing = missingReferences(
      fullWizardState(),
      categories.filter((c) => c.id !== 'c-food'),
      [{ id: 'a-save', isClosed: true, closedDate: null }, { id: 'a-old', isClosed: false }],
    );
    expect(staleLines(fullWizardState(), missing)).toEqual([
      { kind: 'category', id: 'c-food', name: 'Food', amount: 412.37, isIncome: false, reason: 'deleted' },
      { kind: 'transferIn', id: 'a-reserve', name: 'Reserve', amount: 250, isIncome: true, reason: 'deleted' },
      { kind: 'transfer', id: 'a-save', name: 'Savings', amount: 0, isIncome: false, reason: 'closed' },
      { kind: 'excludedAccount', id: 'a-business', name: null, amount: null, isIncome: false, reason: 'deleted' },
    ]);
  });

  it('leaves a line to an account that was closed before the analysis offered it', () => {
    // The fixture was analysed on 2026-12-28.
    const closedOn = (closedDate?: string) =>
      staleLines(fullWizardState(), missingReferences(fullWizardState(), categories,
        accounts.map((a) => (a.id === 'a-save' ? { ...a, isClosed: true, closedDate } : a))));
    expect(closedOn('2026-12-27')).toEqual([]);
    // Somebody else's account, which does not say when.
    expect(closedOn()).toEqual([]);
    expect(closedOn('2026-12-28')).toMatchObject([{ id: 'a-save', reason: 'closed' }]);
  });

  it('leaves a closed account excluded: its past rows are what that is for', () => {
    const closed = accounts.map((a) => ({ ...a, isClosed: a.id === 'a-business' }));
    expect(staleLines(fullWizardState(), missingReferences(fullWizardState(), categories, closed))).toEqual([]);
  });

  it('includes a category that changed type, whose line would count the wrong way', () => {
    const retype = (id: string, categoryType: CategoryType) =>
      categories.map((c) => (c.id === id ? { ...c, categoryType } : c));
    const missing = missingReferences(fullWizardState(), retype('c-food', 'income'), accounts);
    expect(staleLines(fullWizardState(), missing)).toMatchObject([
      { kind: 'category', id: 'c-food', reason: 'retyped' },
    ]);

    // An analysed row says its own type, so a change to Transfer shows as well.
    const state = fullWizardState();
    state.analysisResult!.categories[1].categoryType = 'expense';
    expect(missingReferences(state, retype('c-food', 'transfer'), accounts).categories.get('c-food')).toBe('retyped');
    expect(missingReferences(state, categories, accounts).categories.size).toBe(0);
  });

  it('goes only once it is removed, and its row with it', () => {
    const missing = missingReferences(fullWizardState(), [{ id: 'c-pay', categoryType: 'income' }], []);
    const opened = dropUnchosenMissingRows(fullWizardState(), missing);
    // Nobody chose Fun or Old Savings; Food and Savings were chosen, so they stay.
    expect(opened.analysisResult?.categories.map((c) => c.categoryId)).toEqual(['c-pay', 'c-food']);
    expect(opened.analysisResult?.transfers.map((a) => a.accountId)).toEqual(['a-save']);

    const cleared = dropUnchosenMissingRows(staleLines(opened, missing).reduce(removeStaleLine, opened), missing);
    expect(staleLines(cleared, missing)).toEqual([]);
    expect([...cleared.selectedCategories.keys()]).toEqual(['c-pay']);
    expect(cleared.foldedCategoryIds?.size).toBe(0);
    expect(cleared.selectedTransfers.size + cleared.selectedIncomeTransfers.size).toBe(0);
    expect(cleared.excludedAccountIds).toEqual([]);
    expect(cleared.analysisResult).toMatchObject({ transfers: [], incomeTransfers: [], rollups: [] });
  });
});
