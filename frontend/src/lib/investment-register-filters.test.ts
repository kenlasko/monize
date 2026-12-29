import { describe, expect, it } from 'vitest';
import {
  EMPTY_CASH_FILTERS,
  brokerageFilterNames,
  brokerageFiltersFromSaved,
  cashFiltersFromSaved,
  isBrokerageFiltered,
  savedFromBrokerageFilters,
  savedFromCashFilters,
} from './investment-register-filters';

describe('investment register filters', () => {
  it('does not take a blank search for a filter', () => {
    expect(isBrokerageFiltered(undefined)).toBe(false);
    expect(isBrokerageFiltered({ search: '  ' })).toBe(false);
    expect(isBrokerageFiltered({ search: 'x' })).toBe(true);
    expect(isBrokerageFiltered({ timePeriod: 'last_month' })).toBe(true);
  });

  it('counts two dates as one filter', () => {
    expect(brokerageFilterNames({ startDate: '2026-01-01', endDate: '2026-02-01' })).toEqual(['date']);
  });

  it('reads back the trades filters it saved', () => {
    const filters = {
      securityIds: ['a'],
      action: 'BUY',
      search: 'has:fees',
      timePeriod: 'custom',
      startDate: '2026-01-01',
      endDate: '',
      needsChargeReview: true,
    };
    const saved = savedFromBrokerageFilters(filters);
    expect(saved).toEqual({
      securityIds: ['a'],
      action: 'BUY',
      search: 'has:fees',
      startDate: '2026-01-01',
      needsChargeReview: 'yes',
    });
    expect(brokerageFiltersFromSaved(saved)).toEqual({ ...filters, fromSaved: true });
  });

  it('keeps a named period by its name in both', () => {
    const period = { timePeriod: 'last_month', startDate: '2026-11-01', endDate: '2026-11-30' };
    expect(savedFromBrokerageFilters(period)).toEqual({ timePeriod: 'last_month' });
    expect(savedFromCashFilters({ ...EMPTY_CASH_FILTERS, ...period })).toEqual({
      timePeriod: 'last_month',
    });
  });

  it('reads back the cash filters it saved', () => {
    const filters = { ...EMPTY_CASH_FILTERS, payeeIds: ['p'], categoryIds: ['c'], search: 'x' };
    expect(cashFiltersFromSaved(savedFromCashFilters(filters))).toEqual({
      ...filters,
      fromSaved: true,
    });
  });
});
