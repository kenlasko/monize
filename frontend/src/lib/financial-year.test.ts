import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FINANCIAL_YEAR_START_MONTH,
  financialYearOf,
  financialYearRange,
  financialYearStart,
  isCalendarFinancialYear,
  normalizeFinancialYearStartMonth,
} from './financial-year';

describe('financial-year', () => {
  it.each([
    ['2025-06-30', 7, 2025],
    ['2025-07-01', 7, 2026],
    ['2026-06-30', 7, 2026],
    ['2026-12-31', 7, 2027],
    ['2026-01-01', 1, 2026],
    ['2026-12-31', 1, 2026],
    ['2026-03-31', 4, 2026],
    ['2026-04-01', 4, 2027],
  ])('%s with start month %i is FY%i', (ymd, month, fy) => {
    expect(financialYearOf(ymd, month)).toBe(fy);
  });

  it('treats only a January start as the calendar year', () => {
    expect(isCalendarFinancialYear(1)).toBe(true);
    expect(isCalendarFinancialYear(7)).toBe(false);
  });

  it.each([0, 13, 6.5, null, undefined, '7'])('replaces %p with the default month', (m) => {
    expect(normalizeFinancialYearStartMonth(m)).toBe(DEFAULT_FINANCIAL_YEAR_START_MONTH);
  });

  it.each([
    [2026, 7, '2025-07-01', '2026-06-30'],
    [2026, 1, '2026-01-01', '2026-12-31'],
    [2024, 3, '2023-03-01', '2024-02-29'],
    [2027, 4, '2026-04-01', '2027-03-31'],
  ])('FY%i with start month %i runs %s to %s', (fy, month, start, end) => {
    expect(financialYearRange(fy, month)).toEqual({ start, end });
  });

  it('opens a financial year to date on the first day of the start month', () => {
    expect(financialYearStart('2026-12-07', 7)).toBe('2026-07-01');
    expect(financialYearStart('2026-06-30', 7)).toBe('2025-07-01');
    expect(financialYearStart('2026-12-07', 1)).toBe('2026-01-01');
  });
});
