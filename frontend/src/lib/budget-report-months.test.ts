import { describe, expect, it } from 'vitest';
import { budgetReportMonths, reportPeriodParams } from './budget-report-months';
import { resolveReportPeriod } from './report-period';

const today = '2026-11-28';

describe('budgetReportMonths', () => {
  it('turns each preset into the months it touches', () => {
    // The budget reports resolve their period month-aligned.
    const months = (preset: string, offset = 0) =>
      budgetReportMonths(resolveReportPeriod(preset, offset, { today, alignment: 'month' }));
    // MTD and 1M are both this one month.
    expect(months('mtd')).toEqual({ startMonth: '2026-11', endMonth: '2026-11' });
    expect(months('1m')).toEqual({ startMonth: '2026-11', endMonth: '2026-11' });
    expect(months('3m')).toEqual({ startMonth: '2026-09', endMonth: '2026-11' });
    expect(months('ytd')).toEqual({ startMonth: '2026-01', endMonth: '2026-11' });
    // The current year is the twelve (or sixty) whole months ending this one.
    expect(months('1y')).toEqual({ startMonth: '2025-12', endMonth: '2026-11' });
    expect(months('5y')).toEqual({ startMonth: '2021-12', endMonth: '2026-11' });
    // A stepped-back year is the whole calendar year.
    expect(months('1y', -1)).toEqual({ startMonth: '2025-01', endMonth: '2025-12' });
    expect(months('2y', -1)).toEqual({ startMonth: '2024-01', endMonth: '2025-12' });
    expect(months('mtd', -2)).toEqual({ startMonth: '2026-09', endMonth: '2026-09' });
  });

  it('sends only the end month for All Time', () => {
    expect(budgetReportMonths(resolveReportPeriod('all', 0, { today }))).toEqual({
      endMonth: '2026-11',
    });
  });

  it('keeps every month of a custom range, whatever its days', () => {
    // 16 Jan - 15 Feb is shaped like a rolling year's start and end, and is
    // still January and February.
    expect(budgetReportMonths({ start: '2026-01-16', end: '2026-02-15' })).toEqual({
      startMonth: '2026-01',
      endMonth: '2026-02',
    });
  });

  it('names no window for a range reversed inside one month', () => {
    expect(budgetReportMonths({ start: '2026-04-20', end: '2026-04-10' })).toBeNull();
    expect(budgetReportMonths({ start: '2026-04-16', end: '2026-04-15' })).toBeNull();
  });

  it('names no window for an unfinished or inverted custom range', () => {
    expect(budgetReportMonths({ start: '2026-01-05', end: '' })).toBeNull();
    expect(budgetReportMonths({ start: '2026-03-01', end: '2026-01-31' })).toBeNull();
    expect(budgetReportMonths({ start: '2026-01-15', end: '2026-03-02' })).toEqual({
      startMonth: '2026-01',
      endMonth: '2026-03',
    });
  });
});

describe('reportPeriodParams', () => {
  it('keeps the months form', () => {
    expect(reportPeriodParams(12)).toEqual({ months: 12 });
  });

  it('leaves out an absent start month', () => {
    expect(reportPeriodParams({ endMonth: '2026-11' })).toEqual({ endMonth: '2026-11' });
  });
});
