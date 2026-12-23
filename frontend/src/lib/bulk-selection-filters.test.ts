import { describe, it, expect } from 'vitest';
import { bulkSelectionFilters, type RegisterListFilters } from './bulk-selection-filters';
import { TransactionStatus } from '@/types/transaction';

describe('bulkSelectionFilters', () => {
  // Regression: the select-all payload was hand-listed and carried none of
  // these, so a bulk update or delete reached the rows they hid.
  it('carries the status, currency, attachment and tag-key filters the register lists by', () => {
    const register: RegisterListFilters = {
      accountIds: ['acc-1'],
      categoryIds: ['cat-1'],
      payeeIds: ['payee-1'],
      tagIds: ['tag-1'],
      search: 'coffee',
      amountFrom: 10,
      amountTo: 100,
      statuses: [TransactionStatus.CLEARED],
      originalCurrencyCodes: ['USD'],
      hasAttachments: false,
      tagKey: 'country',
      tagKeyOp: 'contains',
      tagKeyValue: 'can',
    };

    expect(bulkSelectionFilters(register, '2026-01-01', '2026-01-31')).toEqual({
      accountIds: ['acc-1'],
      categoryIds: ['cat-1'],
      payeeIds: ['payee-1'],
      tagIds: ['tag-1'],
      search: 'coffee',
      amountFrom: 10,
      amountTo: 100,
      statuses: [TransactionStatus.CLEARED],
      originalCurrencyCodes: ['USD'],
      hasAttachments: false,
      tagKey: 'country',
      tagKeyOp: 'contains',
      tagKeyValue: 'can',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
    });
  });

  it('leaves out the report side, which travels as the report scope', () => {
    expect(bulkSelectionFilters({ reportSide: 'income', accountIds: ['acc-1'] }, '', '')).toEqual({
      accountIds: ['acc-1'],
    });
  });

  it('sends a float filter as the server names it, so a select-all reaches only what was listed', () => {
    expect(
      bulkSelectionFilters(
        { budgetFloat: { budgetId: 'b-1', categoryId: 'cat-1' }, accountIds: ['acc-1'] },
        '2026-01-01',
        '2026-01-31',
      ),
    ).toEqual({
      accountIds: ['acc-1'],
      floatBudgetId: 'b-1',
      floatCategoryId: 'cat-1',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
    });
    expect(bulkSelectionFilters({ budgetFloat: { budgetId: 'b-1' } }, '', '')).toEqual({
      floatBudgetId: 'b-1',
    });
  });

  it('sends a Sankey transfer filter as the server names it', () => {
    expect(
      bulkSelectionFilters({ sankeyFlow: { node: 'class:savings', accountIds: ['a-1'] }, accountIds: ['a-1'] }, '', ''),
    ).toEqual({ accountIds: ['a-1'], flowNode: 'class:savings', flowAccountIds: ['a-1'] });
  });

  it('sends the tag-key operator only with a key', () => {
    expect(bulkSelectionFilters({ tagKeyOp: 'hasValue' }, '', '')).toEqual({});
  });

  it('drops undefined values and empty dates but keeps a false attachment filter', () => {
    expect(
      bulkSelectionFilters(
        { accountIds: undefined, statuses: undefined, hasAttachments: false },
        '',
        '2026-02-28',
      ),
    ).toEqual({ hasAttachments: false, endDate: '2026-02-28' });
  });
});
