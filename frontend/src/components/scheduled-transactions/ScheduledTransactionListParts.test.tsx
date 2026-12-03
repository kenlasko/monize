import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, cleanup } from '@/test/render';
import { usePreferencesStore } from '@/store/preferencesStore';
import { useDueDateStatus } from './ScheduledTransactionListParts';

describe('useDueDateStatus: the user day', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    usePreferencesStore.setState({ preferences: null });
  });

  it.each([
    ['Pacific/Auckland', '2026-03-31T20:00:00Z', '2026-04-01', 'Due Today'],
    ['Pacific/Auckland', '2026-03-31T20:00:00Z', '2026-03-31', 'Overdue'],
    ['America/Los_Angeles', '2026-04-01T03:00:00Z', '2026-03-31', 'Due Today'],
    ['America/Los_Angeles', '2026-04-01T03:00:00Z', '2026-04-01', 'Due Soon'],
    ['UTC', '2026-03-31T20:00:00Z', '2026-03-31', 'Due Today'],
  ])('%s: at %s, a bill due on %s reads %s', (timezone, instant, due, label) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(instant));
    usePreferencesStore.setState({ preferences: { timezone } as never });
    const { result } = renderHook(() => useDueDateStatus());
    expect(result.current(due)?.label).toBe(label);
  });
});
