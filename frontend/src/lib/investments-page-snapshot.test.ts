import { beforeEach, describe, expect, it } from 'vitest';
import {
  isUnfilteredLanding,
  readTransactionsSnapshot,
  rememberTransactionsLanding,
  writeSelectionSnapshot,
} from './investments-page-snapshot';
import { clearPageSnapshots } from './page-snapshot';

const page = { data: [], pagination: null };
const byDate = { field: 'date', direction: 'desc' } as const;
const bySymbol = { field: 'symbol', direction: 'asc' } as const;

describe('the brokerage register snapshot', () => {
  beforeEach(() => {
    clearPageSnapshots();
  });

  it('is drawn on a return only under the sort that produced it', () => {
    rememberTransactionsLanding(['a1'], 1, {}, { ...page, sort: bySymbol });
    expect(readTransactionsSnapshot(['a1'], bySymbol)?.sort).toEqual(bySymbol);
    expect(readTransactionsSnapshot(['a1'], byDate)).toBeUndefined();
    expect(readTransactionsSnapshot(['a2'], bySymbol)).toBeUndefined();
  });

  it('reads a snapshot written before the register sorted as the date order', () => {
    writeSelectionSnapshot('investments:transactions', ['a1'], page);
    expect(readTransactionsSnapshot(['a1'], byDate)).toBeDefined();
    expect(readTransactionsSnapshot(['a1'], bySymbol)).toBeUndefined();
  });

  it('remembers only the landing view: page 1 with no filter', () => {
    rememberTransactionsLanding(['a1'], 2, {}, { ...page, sort: byDate });
    expect(readTransactionsSnapshot(['a1'], byDate)).toBeUndefined();
    rememberTransactionsLanding(['a1'], 1, { securityIds: ['sec-aapl'] }, { ...page, sort: byDate });
    expect(readTransactionsSnapshot(['a1'], byDate)).toBeUndefined();
    // A search narrows the register too, so its page 1 is not the landing view.
    rememberTransactionsLanding(['a1'], 1, { search: 'has:fees' }, { ...page, sort: byDate });
    expect(readTransactionsSnapshot(['a1'], byDate)).toBeUndefined();
    // A blank search narrows nothing.
    rememberTransactionsLanding(['a1'], 1, { search: '  ' }, { ...page, sort: byDate });
    expect(readTransactionsSnapshot(['a1'], byDate)).toBeDefined();
  });
});

describe('isUnfilteredLanding', () => {
  it('is true for no filter and for a blank search', () => {
    expect(isUnfilteredLanding({})).toBe(true);
    expect(isUnfilteredLanding({ search: '   ', securityIds: [] })).toBe(true);
  });

  it.each([
    [{ securityIds: ['s1'] }],
    [{ action: 'BUY' }],
    [{ search: 'aapl' }],
    [{ startDate: '2024-01-01' }],
    [{ endDate: '2024-12-31' }],
    [{ needsChargeReview: true }],
  ])('is false when %o narrows the register', (filters) => {
    expect(isUnfilteredLanding(filters)).toBe(false);
  });
});
