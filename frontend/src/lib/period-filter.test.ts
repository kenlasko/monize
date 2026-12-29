import { describe, expect, it } from 'vitest';
import { hasDates, readPeriod, withResolvedDates } from './period-filter';

describe('period filters', () => {
  it('works a named period out against today, whatever dates it was kept with', () => {
    const kept = { timePeriod: 'last_month', startDate: '2026-01-01', endDate: '2026-01-31', other: 1 };
    expect(withResolvedDates(kept, 1, '2026-12-28')).toEqual({
      timePeriod: 'last_month',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      other: 1,
    });
  });

  it('gives back the same object when nothing changes, so a request is not repeated', () => {
    const custom = { timePeriod: 'custom', startDate: '2026-01-01', endDate: '' };
    expect(withResolvedDates(custom, 1, '2026-12-28')).toBe(custom);
    const resolved = withResolvedDates({ timePeriod: 'last_month' }, 1, '2026-12-28');
    expect(withResolvedDates(resolved, 1, '2026-12-28')).toBe(resolved);
  });

  it('counts a named period before its dates are worked out, and not "all dates"', () => {
    expect(hasDates({ timePeriod: 'last_month' })).toBe(true);
    expect(hasDates({ timePeriod: 'all_dates' })).toBe(false);
    expect(hasDates({ startDate: '2026-01-01' })).toBe(true);
    expect(hasDates({})).toBe(false);
  });

  it('reads dates without a known period as the reader\'s own', () => {
    expect(readPeriod('last_month', '', '')).toBe('last_month');
    expect(readPeriod('fortnight', '2026-01-01', '')).toBe('custom');
    expect(readPeriod('fortnight', '', '')).toBe('');
  });
});
