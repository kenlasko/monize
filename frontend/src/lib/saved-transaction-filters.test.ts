import { describe, expect, it } from 'vitest';
import { savedFromTransactionFilters, transactionFiltersFromSaved } from './saved-transaction-filters';
import { filtersFromParams } from './transaction-filters';

const read = (query: string) => filtersFromParams(new URLSearchParams(query));

describe('saved transaction filters', () => {
  it('reads back what it saved, lists as lists', () => {
    const state = read(
      'accountIds=a,b&categoryIds=food&payeeIds=p&excludePayeeIds=p&startDate=2026-01-01&endDate=2026-01-31&search=%23150',
    );
    const saved = savedFromTransactionFilters(state, 'active');
    expect(saved.accountIds).toEqual(['a', 'b']);
    expect(saved.search).toBe('#150');
    expect(transactionFiltersFromSaved(saved)).toEqual({ filters: state, accountStatus: 'active' });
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
