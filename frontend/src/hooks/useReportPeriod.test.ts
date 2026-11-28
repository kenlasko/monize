import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook } from '@/test/render';
import { useReportPeriod } from './useReportPeriod';
import { usePreferencesStore } from '@/store/preferencesStore';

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
    expect(result.current.periodNav?.choices).toHaveLength(24);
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
    expect(result.current.resolvedRange).toEqual({ start: '2025-12-01', end: '2026-11-28' });
  });

  it('cuts 1W on the user first weekday', () => {
    usePreferencesStore.setState({ preferences: { weekStartsOn: 0 } } as never);
    const { result } = renderHook(() => useReportPeriod({ defaultRange: '1w' }));
    expect(result.current.resolvedRange).toEqual({ start: '2026-11-22', end: '2026-11-28' });
  });

  it('offers no stepper for All Time or Custom', () => {
    const { result } = renderHook(() => useReportPeriod({ defaultRange: 'all' }));
    expect(result.current.periodNav).toBeUndefined();
    expect(result.current.resolvedRange).toEqual({ start: '', end: '2026-11-28' });
    act(() => result.current.setDateRange('custom'));
    expect(result.current.periodNav).toBeUndefined();
  });
});
