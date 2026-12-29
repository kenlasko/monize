import { describe, expect, it } from 'vitest';
import { dropUnchosenMissingRows, missingReferences, removeStaleLine, staleLines } from './wizard-draft-references';
import { fullWizardState } from './wizard-draft-fixtures';

const categories = ['c-pay', 'c-food', 'c-fun'].map((id) => ({ id }));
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
      [{ id: 'a-save', isClosed: true }, { id: 'a-old', isClosed: false }],
    );
    expect(staleLines(fullWizardState(), missing)).toEqual([
      { kind: 'category', id: 'c-food', name: 'Food', amount: 412.37, isIncome: false, reason: 'deleted' },
      { kind: 'transferIn', id: 'a-reserve', name: 'Reserve', amount: 250, isIncome: true, reason: 'deleted' },
      { kind: 'transfer', id: 'a-save', name: 'Savings', amount: 0, isIncome: false, reason: 'closed' },
      { kind: 'excludedAccount', id: 'a-business', name: null, amount: null, isIncome: false, reason: 'deleted' },
    ]);
  });

  it('leaves a closed account excluded: its past rows are what that is for', () => {
    const closed = accounts.map((a) => ({ ...a, isClosed: a.id === 'a-business' }));
    expect(staleLines(fullWizardState(), missingReferences(fullWizardState(), categories, closed))).toEqual([]);
  });

  it('goes only once it is removed, and its row with it', () => {
    const missing = missingReferences(fullWizardState(), [{ id: 'c-pay' }], []);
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
