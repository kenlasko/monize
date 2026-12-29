import { describe, expect, it } from 'vitest';
import { savedFromTransactionFilters, transactionFiltersFromSaved } from './saved-transaction-filters';
import { filtersFromParams, filtersToParams } from './transaction-filters';

const read = (query: string) => filtersFromParams(new URLSearchParams(query));

describe('saved transaction filters', () => {
  it('reads back what it saved, lists as lists', () => {
    const state = read(
      'accountIds=a,b&categoryIds=food&payeeIds=p&excludePayeeIds=p&startDate=2026-01-01&endDate=2026-01-31&search=%23150',
    );
    const saved = savedFromTransactionFilters(state, 'active');
    expect(saved.accountIds).toEqual(['a', 'b']);
    expect(saved.search).toBe('#150');
    // Marked as saved, so a deleted record's id keeps narrowing; the mark is
    // the page's own and is not part of what is stored.
    const { filters, accountStatus } = transactionFiltersFromSaved(saved);
    expect(filters).toEqual({ ...state, fromSaved: true });
    expect(accountStatus).toBe('active');
    expect(savedFromTransactionFilters(filters, accountStatus)).toEqual(saved);
    expect(read(filtersToParams(filters).toString())).toEqual(filters);
  });

  it('keeps a named period by its name, without the dates it means today', () => {
    const saved = savedFromTransactionFilters(
      { ...read('timePeriod=last_month'), startDate: '2026-11-01', endDate: '2026-11-30' },
      '',
    );
    expect(saved).toEqual({ timePeriod: 'last_month' });
  });

  it('saves nothing for no filters', () => {
    expect(savedFromTransactionFilters(read(''), '')).toEqual({});
  });
});
