import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@/test/render';
import { usePreferencesStore } from '@/store/preferencesStore';
import { useCustomRecurrenceField } from './useCustomRecurrenceField';

describe('useCustomRecurrenceField: the user day', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    usePreferencesStore.setState({ preferences: null });
  });

  it.each([
    ['Pacific/Auckland', '2026-03-31T20:00:00Z', 1],
    ['America/Los_Angeles', '2026-04-01T03:00:00Z', 31],
    ['UTC', '2026-03-31T20:00:00Z', 31],
  ])('%s seeds a new rule from the user today when no due date is set', (timezone, instant, monthDay) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(instant));
    usePreferencesStore.setState({ preferences: { timezone } as never });
    const setRule = vi.fn();
    const { result } = renderHook(() =>
      useCustomRecurrenceField({
        accounts: [],
        splitTransferAccountIds: [],
        frequency: 'CUSTOM',
        nextDueDate: '',
        rule: null,
        setRule,
      }),
    );
    act(() => result.current.editorProps!.onUnitChange('MONTH'));
    expect(setRule).toHaveBeenCalledWith(expect.objectContaining({ unit: 'MONTH', monthDays: [monthDay] }));
  });
});
