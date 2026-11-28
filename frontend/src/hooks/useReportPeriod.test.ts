import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook } from '@/test/render';
import { useReportPeriod } from './useReportPeriod';
import { usePreferencesStore } from '@/store/preferencesStore';

const mockFirstDate = vi.fn();
vi.mock('@/lib/transactions', () => ({
  transactionsApi: { getFirstTransactionDate: () => mockFirstDate() },
}));

describe('useReportPeriod', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Saturday 28 November 2026, midday UTC.
    vi.setSystemTime(new Date(Date.UTC(2026, 10, 28, 12)));
    usePreferencesStore.setState({ preferences: null } as never);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves the current calendar period and labels it', () => {
    const { result } = renderHook(() => useReportPeriod({ defaultRange: '3m' }));
    expect(result.current.resolvedRange).toEqual({ start: '2026-09-01', end: '2026-11-28' });
    expect(result.current.periodNav?.offset).toBe(0);
    expect(result.current.periodNav?.label).toMatch(/Sep.*Nov 2026/);
    expect(result.current.periodNav?.choices).toHaveLength(48);
    // A monthly list does not ask how far back the data goes.
    expect(result.current.periodNav?.onOpen).toBeUndefined();
  });

  it('steps back with the offset and returns to the current period on a new preset', () => {
    const { result } = renderHook(() => useReportPeriod({ defaultRange: '3m' }));
    act(() => result.current.periodNav!.onOffsetChange(-1));
    expect(result.current.resolvedRange).toEqual({ start: '2026-08-01', end: '2026-10-31' });
    act(() => result.current.periodNav!.onOffsetChange(5));
    expect(result.current.offset).toBe(0);

    act(() => result.current.periodNav!.onOffsetChange(-2));
    act(() => result.current.setDateRange('1y'));
    expect(result.current.offset).toBe(0);
    expect(result.current.resolvedRange).toEqual({ start: '2025-11-29', end: '2026-11-28' });
  });

  it('stops the back chevron at 1900, where the servers stop', () => {
    const { result } = renderHook(() => useReportPeriod({ defaultRange: '1y' }));
    expect(result.current.periodNav?.canStepBack).toBe(true);
    // 2026 - 126 = 1900: the whole year 1900 is the last period offered.
    act(() => result.current.periodNav!.onOffsetChange(-125));
    expect(result.current.periodNav?.canStepBack).toBe(true);
    act(() => result.current.periodNav!.onOffsetChange(-126));
    expect(result.current.resolvedRange).toEqual({ start: '1900-01-01', end: '1900-12-31' });
    expect(result.current.periodNav?.canStepBack).toBe(false);
  });

  it('cuts 1W on the user first weekday', () => {
    usePreferencesStore.setState({ preferences: { weekStartsOn: 0 } } as never);
    const { result } = renderHook(() => useReportPeriod({ defaultRange: '1w' }));
    expect(result.current.resolvedRange).toEqual({ start: '2026-11-22', end: '2026-11-28' });
  });

  it('lists every year back to the first transaction once a yearly list opens', async () => {
    vi.useRealTimers();
    mockFirstDate.mockResolvedValue('2012-07-04');
    const { result } = renderHook(() => useReportPeriod({ defaultRange: '1y' }));
    const before = result.current.periodNav!.choices.length;
    expect(before).toBe(10);
    expect(mockFirstDate).not.toHaveBeenCalled();
    await act(async () => {
      result.current.periodNav!.onOpen!();
    });
    expect(mockFirstDate).toHaveBeenCalledTimes(1);
    const currentYear = Number(result.current.resolvedRange.end.slice(0, 4));
    expect(result.current.periodNav!.choices).toHaveLength(currentYear - 2012 + 1);
    // Asked once: a second open reads what it already has.
    await act(async () => {
      result.current.periodNav!.onOpen!();
    });
    expect(mockFirstDate).toHaveBeenCalledTimes(1);
  });

  it('offers no stepper for All Time or Custom', () => {
    const { result } = renderHook(() => useReportPeriod({ defaultRange: 'all' }));
    expect(result.current.periodNav).toBeUndefined();
    expect(result.current.resolvedRange).toEqual({ start: '', end: '2026-11-28' });
    act(() => result.current.setDateRange('custom'));
    expect(result.current.periodNav).toBeUndefined();
  });
});
