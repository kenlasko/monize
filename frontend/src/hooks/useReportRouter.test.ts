import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderHook } from '@/test/render';
import { isFilteredTransactionsHref, useReportRouter } from './useReportRouter';
import { noteRouteChange, resetReportReturn, useReportReturnStore } from '@/store/reportReturnStore';

const REPORT = '/reports/spending-by-payee';

describe('useReportRouter', () => {
  beforeEach(() => {
    resetReportReturn();
    window.history.pushState({}, '', REPORT);
  });
  afterEach(() => resetReportReturn());

  it('names only a Transactions URL with filters as a drill-down', () => {
    expect(isFilteredTransactionsHref('/transactions?payeeId=p1')).toBe(true);
    expect(isFilteredTransactionsHref('/transactions')).toBe(false);
    expect(isFilteredTransactionsHref('/transactions?')).toBe(false);
    expect(isFilteredTransactionsHref('/transactions/deleted?x=1')).toBe(false);
    expect(isFilteredTransactionsHref('/bills')).toBe(false);
  });

  it('marks a drill-down into Transactions as the way back', () => {
    const { result } = renderHook(() => useReportRouter());
    result.current.push('/transactions?payeeId=p1');
    noteRouteChange(REPORT, '/transactions');
    expect(useReportReturnStore.getState().origin?.path).toBe(REPORT);
  });

  it('leaves no mark for any other navigation', () => {
    const { result } = renderHook(() => useReportRouter());
    result.current.push('/transactions');
    noteRouteChange(REPORT, '/transactions');
    expect(useReportReturnStore.getState().origin).toBeNull();
  });
});
