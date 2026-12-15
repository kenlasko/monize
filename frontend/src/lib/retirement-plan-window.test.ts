import { describe, it, expect } from 'vitest';
import {
  daysUntilWindowEnds,
  defaultDeadline,
  earlierPlanYears,
  nextPlanYear,
  storedDeadlinesOf,
  weekendSuggestion,
  windowOf,
} from './retirement-plan-window';

/** An RRSP: 1 March of the following year (spec table A). */
const RRSP = { deadlineMonth: 3, deadlineDay: 1, deadlineYearOffset: 1 } as const;
const CALENDAR = { deadlineMonth: 12, deadlineDay: 31, deadlineYearOffset: 0 } as const;

const TABLE_A = storedDeadlinesOf([
  { taxYear: 2023, deadline: '2024-02-29' },
  { taxYear: 2024, deadline: '2025-03-03' },
  { taxYear: 2025, deadline: '2026-03-02' },
  { taxYear: 2026, deadline: null },
  { taxYear: 2027, deadline: '2028-02-29' },
]);

describe('retirement plan windows', () => {
  it.each([
    [2024, '2024-03-01', '2025-03-03'],
    [2025, '2025-03-04', '2026-03-02'],
    [2026, '2026-03-03', '2027-03-01'],
    [2027, '2027-03-02', '2028-02-29'],
  ])('reads spec table A for %i', (taxYear, startDate, endDate) => {
    expect(windowOf(RRSP, TABLE_A, taxYear)).toEqual({ startDate, endDate });
  });

  it('is the calendar year for the default deadline', () => {
    expect(windowOf(CALENDAR, new Map(), 2026)).toEqual({ startDate: '2026-01-01', endDate: '2026-12-31' });
  });

  it("clamps the default day to the month's length", () => {
    const endOfFebruary = { deadlineMonth: 2, deadlineDay: 31, deadlineYearOffset: 0 } as const;
    expect(defaultDeadline(endOfFebruary, 2026)).toBe('2026-02-28');
    expect(defaultDeadline(endOfFebruary, 2028)).toBe('2028-02-29');
  });

  it('suggests the Monday after a weekend deadline, and nothing for a weekday', () => {
    expect(weekendSuggestion(RRSP, 2024)).toBe('2025-03-03'); // a Saturday
    expect(weekendSuggestion(RRSP, 2025)).toBe('2026-03-02'); // a Sunday
    expect(weekendSuggestion(RRSP, 2026)).toBeNull(); // a Monday
  });

  it('counts the days left only inside the last two months', () => {
    const window = windowOf(RRSP, TABLE_A, 2026);
    expect(daysUntilWindowEnds(window, '2026-12-31')).toBeNull();
    expect(daysUntilWindowEnds(window, '2027-01-01')).toBe(59);
    expect(daysUntilWindowEnds(window, '2027-02-17')).toBe(12);
    expect(daysUntilWindowEnds(window, '2027-03-01')).toBe(0);
    expect(daysUntilWindowEnds(window, '2027-03-02')).toBeNull();
    expect(daysUntilWindowEnds(window, '2026-03-02')).toBeNull();
  });

  it('offers next year up to the last tax year allowed', () => {
    expect(nextPlanYear(2026)).toBe(2027);
    expect(nextPlanYear(2099)).toBe(2100);
    expect(nextPlanYear(2100)).toBeNull();
  });

  it('offers the unlisted years before the current one, newest first, from 1900', () => {
    const years = earlierPlanYears([2027, 2026, 2024], 2026);
    expect(years.slice(0, 2)).toEqual([2025, 2023]);
    expect(years.at(-1)).toBe(1994);
    expect(earlierPlanYears([1902], 1902)).toEqual([1901, 1900]);
    expect(earlierPlanYears([1900], 1900)).toEqual([]);
  });
});
