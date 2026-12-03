import { beforeEach, describe, expect, it } from 'vitest';
import {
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
    rememberTransactionsLanding(['a1'], 1, { symbol: 'AAPL' }, { ...page, sort: byDate });
    expect(readTransactionsSnapshot(['a1'], byDate)).toBeUndefined();
  });
});
