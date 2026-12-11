import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook } from '@/test/render';
import { useBillsSort } from './useBillsSort';
import { BILLS_SORT_STORAGE_KEY } from '@/lib/bills-sort';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';

const row = (name: string, nextDueDate: string, lastPostedDate: string | null) =>
  ({
    id: name,
    name,
    amount: -10,
    currencyCode: 'CAD',
    nextDueDate,
    nextOverride: null,
    lastPostedDate,
    isActive: true,
    autoPost: false,
    isTransfer: false,
    isSplit: false,
    isInvestment: false,
    account: null,
    category: null,
  }) as unknown as ScheduledTransaction;

const rows = [
  row('Late', '2026-12-30', '2026-10-01'),
  row('Soon', '2026-12-02', '2026-11-20'),
];
const convert = (amount: number) => amount;
const labels = new Map<string, string>();

describe('useBillsSort', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('opens soonest next occurrence first', () => {
    const { result } = renderHook(() => useBillsSort(rows, convert, labels));
    expect(result.current.sort).toEqual({ field: 'schedule', direction: 'asc' });
    expect(result.current.sorted.map((r) => r.name)).toEqual(['Soon', 'Late']);
  });

  it('sorts by a clicked column, flips it on a second click, and remembers it', () => {
    const { result } = renderHook(() => useBillsSort(rows, convert, labels));
    act(() => result.current.changeSort('lastPaid'));
    expect(result.current.sorted.map((r) => r.name)).toEqual(['Late', 'Soon']);
    act(() => result.current.changeSort('lastPaid'));
    expect(result.current.sort).toEqual({ field: 'lastPaid', direction: 'desc' });
    expect(result.current.sorted.map((r) => r.name)).toEqual(['Soon', 'Late']);
    expect(JSON.parse(window.localStorage.getItem(BILLS_SORT_STORAGE_KEY) ?? 'null')).toEqual({
      field: 'lastPaid',
      direction: 'desc',
    });
  });

  it('ignores a stored value that is not a Bills sort', () => {
    window.localStorage.setItem(BILLS_SORT_STORAGE_KEY, JSON.stringify({ field: 'payee', direction: 'asc' }));
    const { result } = renderHook(() => useBillsSort(rows, convert, labels));
    expect(result.current.sort).toEqual({ field: 'schedule', direction: 'asc' });
  });
});
