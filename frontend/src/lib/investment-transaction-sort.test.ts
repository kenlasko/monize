import { describe, expect, it } from 'vitest';
import {
  adoptSort,
  DEFAULT_INVESTMENT_TRANSACTION_SORT,
  INVESTMENT_TRANSACTION_SORT_FIELDS,
  nextInvestmentTransactionSort,
  resolveInvestmentRegisterSort,
  type InvestmentTransactionSort,
} from './investment-transaction-sort';

const none = new Set<never>();

describe('nextInvestmentTransactionSort', () => {
  it('reverses the column already sorted by', () => {
    expect(nextInvestmentTransactionSort({ field: 'symbol', direction: 'asc' }, 'symbol')).toEqual({
      field: 'symbol',
      direction: 'desc',
    });
    expect(nextInvestmentTransactionSort(DEFAULT_INVESTMENT_TRANSACTION_SORT, 'date')).toEqual({
      field: 'date',
      direction: 'asc',
    });
  });

  it('starts a new column the way it is read', () => {
    expect(nextInvestmentTransactionSort(DEFAULT_INVESTMENT_TRANSACTION_SORT, 'symbol').direction).toBe('asc');
    expect(nextInvestmentTransactionSort(DEFAULT_INVESTMENT_TRANSACTION_SORT, 'action').direction).toBe('asc');
    expect(nextInvestmentTransactionSort(DEFAULT_INVESTMENT_TRANSACTION_SORT, 'total').direction).toBe('desc');
    expect(nextInvestmentTransactionSort({ field: 'total', direction: 'asc' }, 'date').direction).toBe('desc');
  });
});

describe('resolveInvestmentRegisterSort', () => {
  it('keeps a usable remembered sort', () => {
    for (const field of INVESTMENT_TRANSACTION_SORT_FIELDS) {
      const sort: InvestmentTransactionSort = { field, direction: 'asc' };
      expect(resolveInvestmentRegisterSort(sort, none)).toBe(sort);
    }
  });

  it('falls back from a value the server would refuse', () => {
    expect(
      resolveInvestmentRegisterSort({ field: 'payee', direction: 'asc' } as unknown as InvestmentTransactionSort, none),
    ).toEqual(DEFAULT_INVESTMENT_TRANSACTION_SORT);
    expect(
      resolveInvestmentRegisterSort({ field: 'total', direction: 'up' } as unknown as InvestmentTransactionSort, none),
    ).toEqual(DEFAULT_INVESTMENT_TRANSACTION_SORT);
    expect(resolveInvestmentRegisterSort(undefined, none)).toEqual(DEFAULT_INVESTMENT_TRANSACTION_SORT);
  });

  it('falls back from a hidden column, storage untouched', () => {
    const sort: InvestmentTransactionSort = { field: 'price', direction: 'desc' };
    expect(resolveInvestmentRegisterSort(sort, new Set(['price'] as const))).toEqual(
      DEFAULT_INVESTMENT_TRANSACTION_SORT,
    );
    expect(resolveInvestmentRegisterSort(sort, new Set(['shares'] as const))).toBe(sort);
  });
});

describe('adoptSort', () => {
  it('keeps the previous object for the same order and adopts a different one', () => {
    const previous: InvestmentTransactionSort = { field: 'symbol', direction: 'asc' };
    expect(adoptSort<InvestmentTransactionSort>({ field: 'symbol', direction: 'asc' })(previous)).toBe(previous);
    const next: InvestmentTransactionSort = { field: 'symbol', direction: 'desc' };
    expect(adoptSort(next)(previous)).toBe(next);
    expect(adoptSort(next)(undefined)).toBe(next);
  });
});
