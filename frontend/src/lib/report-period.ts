/**
 * Calendar-aligned report periods, and the chevron stepping between them.
 *
 * A report's preset names the SHAPE of its period (a week, a month, three
 * months, a year); the offset says how many steps back from the period holding
 * today it sits. Offset 0 is the current period, cut at today; every negative
 * offset is an earlier one. `docs/specs/report-period-navigation.md` holds the
 * truth table this file implements.
 *
 * | Preset | Period | One step |
 * |---|---|---|
 * | 1D | one day | a day |
 * | 1W | the week (from the user's first weekday) | a week |
 * | MTD | the 1st up to today's day of the month | a month |
 * | 1M | a calendar month | a month |
 * | 3M, 6M | three / six calendar months | a month |
 * | YTD | 1 January up to today's month and day | a year |
 * | 1Y, 2Y, 5Y, 10Y | 12 / 24 / 60 / 120 calendar months | a year |
 * | All, Custom | not stepped | - |
 *
 * The current period's end is today, never the end of its month or week: data
 * only exists up to today. MTD and YTD keep today's day when stepped back, so
 * each earlier period covers the same stretch (Oct 1-28, Jan 1-Nov 28 2025).
 *
 * Separate from `resolveRangePreset` on purpose: the dashboard widgets and the
 * Investments page keep their rolling windows; only the reports are calendar
 * periods.
 *
 * Integer arithmetic on the civil calendar throughout (`calendar-month.ts`),
 * never a `Date` in the browser's zone, which can slide a day across DST.
 */
import {
  type WeekStart,
  daysInMonth,
  dayOfWeek,
  formatYmd,
  shiftDate,
  shiftMonth,
} from './calendar-month';
import { intlLocale } from './helpers/intl-locale';

export type ReportPeriodStep = 'day' | 'week' | 'month' | 'year';

interface PeriodShape {
  step: ReportPeriodStep;
  /** Calendar months the period spans, for the month-built shapes. */
  months?: number;
}

const PERIOD_SHAPES: Readonly<Record<string, PeriodShape>> = {
  '1d': { step: 'day' },
  '1w': { step: 'week' },
  mtd: { step: 'month' },
  '1m': { step: 'month', months: 1 },
  '3m': { step: 'month', months: 3 },
  '6m': { step: 'month', months: 6 },
  ytd: { step: 'year' },
  '1y': { step: 'year', months: 12 },
  '2y': { step: 'year', months: 24 },
  '5y': { step: 'year', months: 60 },
  '10y': { step: 'year', months: 120 },
};

/** How many periods the dropdown lists, by step: a short list for years. */
export const REPORT_PERIOD_DROPDOWN_DEPTH: Readonly<Record<ReportPeriodStep, number>> = {
  day: 24,
  week: 24,
  month: 24,
  year: 10,
};

export interface ReportPeriodOptions {
  /** The user's day (YYYY-MM-DD, `useFinancialToday()`). */
  today: string;
  /** The user's first weekday (`preferences.weekStartsOn`); Monday by default. */
  weekStartsOn?: WeekStart;
  /** Custom start date (YYYY-MM-DD); only read for 'custom'. */
  startDate?: string;
  /** Custom end date (YYYY-MM-DD); only read for 'custom'. */
  endDate?: string;
}

export interface ReportPeriodRange {
  /** First day, YYYY-MM-DD; empty for All Time (no lower bound). */
  start: string;
  /** Last day, YYYY-MM-DD; never after today. */
  end: string;
}

/** Whether `preset` names a period the chevrons can step (not All or Custom). */
export function isSteppablePeriod(preset: string): boolean {
  return Object.prototype.hasOwnProperty.call(PERIOD_SHAPES, preset);
}

/** The unit one chevron click moves `preset` by, or `null` for All and Custom. */
export function reportPeriodStep(preset: string): ReportPeriodStep | null {
  return isSteppablePeriod(preset) ? PERIOD_SHAPES[preset].step : null;
}

function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y, m, d];
}

function minDate(a: string, b: string): string {
  return a < b ? a : b;
}

function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return formatYmd(y, m, daysInMonth(y, m));
}

/** `date` clamped to `month`: the same day, or the month's last when it is shorter. */
function sameDayIn(month: string, day: number): string {
  const [y, m] = month.split('-').map(Number);
  return formatYmd(y, m, Math.min(day, daysInMonth(y, m)));
}

/**
 * The period `offset` steps before the one holding today. A positive offset is
 * treated as 0: there is no period after today's.
 */
export function resolveReportPeriod(
  preset: string,
  offset: number,
  options: ReportPeriodOptions,
): ReportPeriodRange {
  const { today, weekStartsOn = 1, startDate = '', endDate = '' } = options;
  if (preset === 'custom') return { start: startDate, end: endDate };
  const shape = PERIOD_SHAPES[preset];
  if (!shape) return { start: '', end: today };

  const k = Math.min(0, Math.trunc(offset));
  const [ty, tm, td] = parts(today);
  const thisMonth = today.slice(0, 7);

  switch (preset) {
    case '1d': {
      const day = shiftDate(today, k);
      return { start: day, end: day };
    }
    case '1w': {
      const intoWeek = (dayOfWeek(today) - weekStartsOn + 7) % 7;
      const start = shiftDate(shiftDate(today, -intoWeek), 7 * k);
      return { start, end: minDate(shiftDate(start, 6), today) };
    }
    case 'mtd': {
      const month = shiftMonth(thisMonth, k);
      return { start: `${month}-01`, end: sameDayIn(month, td) };
    }
    case 'ytd': {
      const year = String(ty + k).padStart(4, '0');
      return {
        start: `${year}-01-01`,
        end: sameDayIn(`${year}-${String(tm).padStart(2, '0')}`, td),
      };
    }
    default: {
      const months = shape.months ?? 1;
      const lastMonth = shiftMonth(thisMonth, shape.step === 'year' ? 12 * k : k);
      const firstMonth = shiftMonth(lastMonth, -(months - 1));
      return { start: `${firstMonth}-01`, end: minDate(monthEnd(lastMonth), today) };
    }
  }
}

function utcDate(date: string): Date {
  const [y, m, d] = parts(date);
  return new Date(Date.UTC(y, m - 1, d, 12));
}

function formatSpan(
  start: string,
  end: string,
  locale: string,
  fields: Intl.DateTimeFormatOptions,
): string {
  const formatter = new Intl.DateTimeFormat(locale, { ...fields, timeZone: 'UTC' });
  if (start === end) return formatter.format(utcDate(start));
  if (typeof formatter.formatRange === 'function') {
    return formatter.formatRange(utcDate(start), utcDate(end));
  }
  return `${formatter.format(utcDate(start))} - ${formatter.format(utcDate(end))}`;
}

const DAY_FIELDS: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };
const MONTH_FIELDS: Intl.DateTimeFormatOptions = { month: 'short', year: 'numeric' };

/**
 * The period's caption, in the reader's language: "Nov 2026", "Sep - Nov 2026",
 * "Nov 23 - 28, 2026". Month and day names come from `Intl`, never a catalog.
 */
export function formatReportPeriod(
  preset: string,
  range: ReportPeriodRange,
  locale: string | undefined,
): string {
  const lang = intlLocale(locale);
  if (!range.start || !range.end) return '';
  switch (preset) {
    case '1d':
      return formatSpan(range.start, range.end, lang, { ...DAY_FIELDS, weekday: 'short' });
    case '1w':
    case 'mtd':
    case 'ytd':
      return formatSpan(range.start, range.end, lang, DAY_FIELDS);
    default:
      return formatSpan(range.start.slice(0, 8) + '01', range.end.slice(0, 8) + '01', lang, MONTH_FIELDS);
  }
}

export interface ReportPeriodChoice {
  offset: number;
  label: string;
}

/**
 * The periods the dropdown offers, newest first: the current one and the
 * `REPORT_PERIOD_DROPDOWN_DEPTH` before it, extended to reach `offset` when the
 * chevrons have stepped past the end of the list.
 */
export function reportPeriodChoices(
  preset: string,
  offset: number,
  options: ReportPeriodOptions & { locale?: string },
): ReportPeriodChoice[] {
  const step = reportPeriodStep(preset);
  if (!step) return [];
  const count = Math.max(REPORT_PERIOD_DROPDOWN_DEPTH[step], 1 - Math.min(0, offset));
  return Array.from({ length: count }, (_, index) => {
    const choiceOffset = 0 - index;
    return {
      offset: choiceOffset,
      label: formatReportPeriod(
        preset,
        resolveReportPeriod(preset, choiceOffset, options),
        options.locale,
      ),
    };
  });
}

/**
 * The preset lists the reports offer (Custom is the selector's own button).
 * One list per family of report, so two reports of the same family cannot
 * drift apart.
 */
/** Spending and cash flow: a week up to five years. */
export const REPORT_RANGES_SPENDING = ['1w', 'mtd', '1m', '3m', 'ytd', '1y', '2y', '5y', 'all'] as const;
/** Month-bucketed trends and investment income: six months up. */
export const REPORT_RANGES_TREND = ['6m', 'ytd', '1y', '2y', '5y', 'all'] as const;
/** Income by source and the budget reports: a month up. */
export const REPORT_RANGES_MONTHLY = ['mtd', '1m', '3m', 'ytd', '1y', '2y', '5y', 'all'] as const;
/** Market performance: a day up. */
export const REPORT_RANGES_MARKET = ['1d', '1w', 'mtd', '1m', '3m', 'ytd', '1y', '2y', '5y', 'all'] as const;

/**
 * Year Over Year's windows are whole calendar years, not trailing months: its
 * 2Y is 2025-2026, stepped one year per click. `endYear` is the window's last
 * year; `offset` steps back from the current year.
 */
export function yearWindow(
  years: number,
  offset: number,
  currentYear: number,
): { startYear: number; endYear: number } {
  const endYear = currentYear + Math.min(0, Math.trunc(offset));
  return { startYear: endYear - years + 1, endYear };
}

/** "2025 - 2026" (or "2026" for one year), in the reader's language. */
export function formatYearSpan(startYear: number, endYear: number, locale: string | undefined): string {
  const pad = (year: number) => String(year).padStart(4, '0');
  return formatSpan(`${pad(startYear)}-01-01`, `${pad(endYear)}-01-01`, intlLocale(locale), {
    year: 'numeric',
  });
}

/** The year windows the dropdown lists, newest first (`REPORT_PERIOD_DROPDOWN_DEPTH.year` deep). */
export function yearWindowChoices(
  years: number,
  offset: number,
  currentYear: number,
  locale: string | undefined,
): ReportPeriodChoice[] {
  const count = Math.max(REPORT_PERIOD_DROPDOWN_DEPTH.year, 1 - Math.min(0, offset));
  return Array.from({ length: count }, (_, index) => {
    const choiceOffset = 0 - index;
    const { startYear, endYear } = yearWindow(years, choiceOffset, currentYear);
    return { offset: choiceOffset, label: formatYearSpan(startYear, endYear, locale) };
  });
}

/** The first year Year Over Year's Custom offers; the server's own lower bound. */
export const YEAR_OVER_YEAR_MIN_YEAR = 1900;
