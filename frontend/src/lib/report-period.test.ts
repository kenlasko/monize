import { describe, expect, it } from 'vitest';
import {
  formatReportPeriod,
  isSteppablePeriod,
  reportPeriodChoices,
  resolveReportPeriod,
  formatYearSpan,
  yearWindow,
  yearWindowChoices,
} from './report-period';

// Saturday 28 November 2026.
const today = '2026-11-28';
const at = (preset: string, offset: number, extra = {}) =>
  resolveReportPeriod(preset, offset, { today, ...extra });
const label = (preset: string, offset: number) =>
  formatReportPeriod(preset, at(preset, offset), 'en');

describe('resolveReportPeriod', () => {
  it('steps 1D one day at a time', () => {
    expect(at('1d', 0)).toEqual({ start: '2026-11-28', end: '2026-11-28' });
    expect(at('1d', -1)).toEqual({ start: '2026-11-27', end: '2026-11-27' });
  });

  it('cuts 1W on the user first weekday and ends the current week today', () => {
    // Monday start: the week of Mon 23 Nov.
    expect(at('1w', 0)).toEqual({ start: '2026-11-23', end: '2026-11-28' });
    expect(at('1w', -1)).toEqual({ start: '2026-11-16', end: '2026-11-22' });
    // Sunday start: Sat 28 Nov sits in the week of Sun 22 Nov.
    expect(at('1w', 0, { weekStartsOn: 0 })).toEqual({ start: '2026-11-22', end: '2026-11-28' });
  });

  it('keeps today’s day of the month when MTD steps back (like-for-like)', () => {
    expect(at('mtd', 0)).toEqual({ start: '2026-11-01', end: '2026-11-28' });
    expect(at('mtd', -1)).toEqual({ start: '2026-10-01', end: '2026-10-28' });
    // February has no 30th: clamped to its last day.
    expect(
      resolveReportPeriod('mtd', -1, { today: '2026-03-30' }),
    ).toEqual({ start: '2026-02-01', end: '2026-02-28' });
  });

  it('makes 1M a calendar month, whole when in the past', () => {
    expect(at('1m', 0)).toEqual({ start: '2026-11-01', end: '2026-11-28' });
    expect(at('1m', -1)).toEqual({ start: '2026-10-01', end: '2026-10-31' });
    expect(at('1m', -11)).toEqual({ start: '2025-12-01', end: '2025-12-31' });
  });

  it('steps 3M and 6M by one month', () => {
    expect(at('3m', 0)).toEqual({ start: '2026-09-01', end: '2026-11-28' });
    expect(at('3m', -1)).toEqual({ start: '2026-08-01', end: '2026-10-31' });
    expect(at('3m', -10)).toEqual({ start: '2025-11-01', end: '2026-01-31' });
    expect(at('6m', 0)).toEqual({ start: '2026-06-01', end: '2026-11-28' });
  });

  it('keeps today’s month and day when YTD steps back a year', () => {
    expect(at('ytd', 0)).toEqual({ start: '2026-01-01', end: '2026-11-28' });
    expect(at('ytd', -1)).toEqual({ start: '2025-01-01', end: '2025-11-28' });
    expect(
      resolveReportPeriod('ytd', -1, { today: '2028-02-29' }),
    ).toEqual({ start: '2027-01-01', end: '2027-02-28' });
  });

  it('makes 1Y/2Y/5Y trailing calendar months that step by a year', () => {
    expect(at('1y', 0)).toEqual({ start: '2025-12-01', end: '2026-11-28' });
    expect(at('1y', -1)).toEqual({ start: '2024-12-01', end: '2025-11-30' });
    expect(at('2y', 0)).toEqual({ start: '2024-12-01', end: '2026-11-28' });
    expect(at('5y', -1)).toEqual({ start: '2020-12-01', end: '2025-11-30' });
  });

  it('never resolves a period after today', () => {
    expect(at('1m', 3)).toEqual(at('1m', 0));
  });

  it('leaves All Time unbounded and Custom to its dates', () => {
    expect(at('all', -4)).toEqual({ start: '', end: today });
    expect(at('custom', 0, { startDate: '2026-01-05', endDate: '2026-02-01' })).toEqual({
      start: '2026-01-05',
      end: '2026-02-01',
    });
    expect(isSteppablePeriod('all')).toBe(false);
    expect(isSteppablePeriod('custom')).toBe(false);
    expect(isSteppablePeriod('3m')).toBe(true);
  });
});

describe('formatReportPeriod', () => {
  // Intl separates a range with a thin-spaced en dash; compare on the words.
  const words = (text: string) => text.replace(/[   \s]+/g, ' ').replace(/–/g, '-');

  it('names month periods by their months', () => {
    expect(words(label('1m', 0))).toBe('Nov 2026');
    expect(words(label('3m', 0))).toBe('Sep - Nov 2026');
    expect(words(label('3m', -10))).toBe('Nov 2025 - Jan 2026');
    expect(words(label('1y', 0))).toBe('Dec 2025 - Nov 2026');
  });

  it('names day-cut periods by their days', () => {
    expect(words(label('mtd', -1))).toBe('Oct 1 - 28, 2026');
    expect(words(label('ytd', -1))).toBe('Jan 1 - Nov 28, 2025');
    expect(words(label('1w', 0))).toBe('Nov 23 - 28, 2026');
    expect(words(label('1d', 0))).toBe('Sat, Nov 28, 2026');
  });

  it('falls back to English for the pseudo-locale', () => {
    expect(words(formatReportPeriod('1m', at('1m', 0), 'xx'))).toBe('Nov 2026');
  });
});

describe('reportPeriodChoices', () => {
  it('lists 24 months or 10 years, newest first', () => {
    const months = reportPeriodChoices('1m', 0, { today, locale: 'en' });
    expect(months).toHaveLength(24);
    expect(months[0].offset).toBe(0);
    expect(months[1].offset).toBe(-1);
    expect(reportPeriodChoices('1y', 0, { today, locale: 'en' })).toHaveLength(10);
  });

  it('reaches a period the chevrons stepped past the end of the list', () => {
    const choices = reportPeriodChoices('1y', -14, { today, locale: 'en' });
    expect(choices).toHaveLength(15);
    expect(choices.at(-1)?.offset).toBe(-14);
  });

  it('offers nothing for All Time or Custom', () => {
    expect(reportPeriodChoices('all', 0, { today })).toEqual([]);
  });
});

describe('yearWindow', () => {
  const words = (text: string) => text.replace(/[   \s]+/g, ' ').replace(/–/g, '-');

  it('ends on the current year and steps back one year at a time', () => {
    expect(yearWindow(2, 0, 2026)).toEqual({ startYear: 2025, endYear: 2026 });
    expect(yearWindow(2, -1, 2026)).toEqual({ startYear: 2024, endYear: 2025 });
    expect(yearWindow(5, -3, 2026)).toEqual({ startYear: 2019, endYear: 2023 });
  });

  it('labels the years and lists ten windows', () => {
    expect(words(formatYearSpan(2025, 2026, 'en'))).toBe('2025 - 2026');
    expect(formatYearSpan(2026, 2026, 'en')).toBe('2026');
    const choices = yearWindowChoices(3, 0, 2026, 'en');
    expect(choices).toHaveLength(10);
    expect(words(choices[1].label)).toBe('2023 - 2025');
  });
});
