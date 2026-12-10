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
 * | FYTD | the first day of the user's financial year up to today's month and day | a year |
 * | 1Y, 2Y, 5Y, 10Y | now: the last 1 / 2 / 5 / 10 years of days; earlier: that many whole calendar years | a year |
 * | All, Custom | not stepped | - |
 *
 * The current period's end is today, never the end of its month or week: data
 * only exists up to today. MTD and YTD keep today's day when stepped back, so
 * each earlier period covers the same stretch (Oct 1-28, Jan 1-Nov 28 2025).
 * The year presets are rolling only for the current period (1Y on 28 Nov 2026
 * is 29 Nov 2025-28 Nov 2026, 365 days); one step back is the previous whole
 * calendar year (2025), then 2024, so a past year is never split across two
 * entries.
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
import { dateLocale, intlLocale } from './helpers/intl-locale';
import {
  DEFAULT_FINANCIAL_YEAR_START_MONTH,
  financialYearOf,
  financialYearRange,
} from './financial-year';

export type ReportPeriodStep = 'day' | 'week' | 'month' | 'year';

interface PeriodShape {
  step: ReportPeriodStep;
  /** Calendar months the period spans, for the month-built shapes. */
  months?: number;
  /** Years the period spans, for the year presets (rolling now, whole years before). */
  years?: number;
}

const PERIOD_SHAPES: Readonly<Record<string, PeriodShape>> = {
  '1d': { step: 'day' },
  '1w': { step: 'week' },
  mtd: { step: 'month' },
  '1m': { step: 'month', months: 1 },
  '3m': { step: 'month', months: 3 },
  '6m': { step: 'month', months: 6 },
  ytd: { step: 'year' },
  fytd: { step: 'year' },
  '1y': { step: 'year', years: 1 },
  '2y': { step: 'year', years: 2 },
  '5y': { step: 'year', years: 5 },
  '10y': { step: 'year', years: 10 },
};

/**
 * How many periods the dropdown lists, by step. A yearly list reaches back to
 * the first year with data once that is known (`yearChoiceCount`); 10 is its
 * length until then.
 */
export const REPORT_PERIOD_DROPDOWN_DEPTH: Readonly<Record<ReportPeriodStep, number>> = {
  day: 48,
  week: 48,
  month: 48,
  year: 10,
};

/**
 * How many yearly periods to list: every window whose last year is on or after
 * `firstYear` (the year of the first transaction), so no year with data is out
 * of reach and none before it is offered; the default depth while unknown.
 */
function yearChoiceCount(currentYear: number, firstYear: number | null | undefined): number {
  if (firstYear == null || firstYear > currentYear) return REPORT_PERIOD_DROPDOWN_DEPTH.year;
  return currentYear - firstYear + 1;
}

export interface ReportPeriodOptions {
  /** The user's day (YYYY-MM-DD, `useFinancialToday()`). */
  today: string;
  /** The user's first weekday (`preferences.weekStartsOn`); Monday by default. */
  weekStartsOn?: WeekStart;
  /** Custom start date (YYYY-MM-DD); only read for 'custom'. */
  startDate?: string;
  /** Custom end date (YYYY-MM-DD); only read for 'custom'. */
  endDate?: string;
  /**
   * `month` for a report that buckets by calendar month: the rolling current
   * 1Y-10Y then opens on the 1st of the month after the same date N years back
   * (1Y on 28 Nov 2026 is 1 Dec 2025 - 28 Nov 2026), so its first bucket is a
   * whole month, not two days of one. Every other period is month-aligned
   * already.
   */
  alignment?: 'day' | 'month';
  /**
   * The month (1-12) the user's financial year starts
   * (`preferences.financialYearStartMonth`), for FYTD; July by default.
   */
  financialYearStartMonth?: number;
}

export interface ReportPeriodRange {
  /** First day, YYYY-MM-DD; empty for All Time (no lower bound). */
  start: string;
  /** Last day, YYYY-MM-DD; never after today. */
  end: string;
}

/**
 * The earliest day a report period may open on: the servers' own lower bound
 * (budget months and Year Over Year years from 1900), so the back chevron
 * stops before a request it would refuse.
 */
export const REPORT_PERIOD_MIN_DATE = '1900-01-01';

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
  const {
    today,
    weekStartsOn = 1,
    startDate = '',
    endDate = '',
    alignment = 'day',
    financialYearStartMonth = DEFAULT_FINANCIAL_YEAR_START_MONTH,
  } = options;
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
    case 'fytd': {
      // The financial year k steps back, cut at today's month and day in it
      // (today is inside its own financial year, so the same date k years
      // back is inside that one).
      const { start } = financialYearRange(financialYearOf(today, financialYearStartMonth) + k, financialYearStartMonth);
      return {
        start,
        end: sameDayIn(`${String(ty + k).padStart(4, '0')}-${String(tm).padStart(2, '0')}`, td),
      };
    }
    default: {
      if (shape.years) {
        if (k === 0) {
          // The last N years of days, ending today: the day after the same
          // date N years back (Feb 29 clamps to Feb 28 first).
          const back = sameDayIn(`${String(ty - shape.years).padStart(4, '0')}-${String(tm).padStart(2, '0')}`, td);
          const start =
            alignment === 'month' ? `${shiftMonth(back.slice(0, 7), 1)}-01` : shiftDate(back, 1);
          return { start, end: today };
        }
        const endYear = ty + k;
        const pad = (year: number) => String(year).padStart(4, '0');
        return { start: `${pad(endYear - shape.years + 1)}-01-01`, end: `${pad(endYear)}-12-31` };
      }
      const months = shape.months ?? 1;
      const lastMonth = shiftMonth(thisMonth, k);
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
  const formatter = new Intl.DateTimeFormat(dateLocale(locale), { ...fields, timeZone: 'UTC' });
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
    case 'fytd':
      return formatSpan(range.start, range.end, lang, DAY_FIELDS);
    case '1y':
    case '2y':
    case '5y':
    case '10y':
      // Whole calendar years read as years ("2025", "2024 - 2025"); the
      // rolling current period by its days.
      return range.start.endsWith('-01-01') && range.end.endsWith('-12-31')
        ? formatSpan(range.start, range.end, lang, { year: 'numeric' })
        : formatSpan(range.start, range.end, lang, DAY_FIELDS);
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
 * `REPORT_PERIOD_DROPDOWN_DEPTH` before it (for a yearly step, back to
 * `firstYear`), extended to reach `offset` when the chevrons have stepped past
 * the end of the list.
 */
export function reportPeriodChoices(
  preset: string,
  offset: number,
  options: ReportPeriodOptions & { locale?: string; firstYear?: number | null },
): ReportPeriodChoice[] {
  const step = reportPeriodStep(preset);
  if (!step) return [];
  const currentYear =
    preset === 'fytd'
      ? financialYearOf(options.today, options.financialYearStartMonth ?? DEFAULT_FINANCIAL_YEAR_START_MONTH)
      : Number(options.today.slice(0, 4));
  const depth =
    step === 'year'
      ? yearChoiceCount(currentYear, options.firstYear)
      : REPORT_PERIOD_DROPDOWN_DEPTH[step];
  const count = Math.max(depth, 1 - Math.min(0, offset));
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
export const REPORT_RANGES_SPENDING = ['1w', 'mtd', '1m', '3m', 'ytd', 'fytd', '1y', '2y', '5y', 'all'] as const;
/** Month-bucketed trends and investment income: six months up. */
export const REPORT_RANGES_TREND = ['6m', 'ytd', 'fytd', '1y', '2y', '5y', 'all'] as const;
/** Income by source and the budget reports: a month up. */
export const REPORT_RANGES_MONTHLY = ['mtd', '1m', '3m', 'ytd', 'fytd', '1y', '2y', '5y', 'all'] as const;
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

/** The year windows the dropdown lists, newest first, back to the window ending in `firstYear`. */
export function yearWindowChoices(
  years: number,
  offset: number,
  currentYear: number,
  locale: string | undefined,
  firstYear?: number | null,
): ReportPeriodChoice[] {
  const count = Math.max(yearChoiceCount(currentYear, firstYear), 1 - Math.min(0, offset));
  return Array.from({ length: count }, (_, index) => {
    const choiceOffset = 0 - index;
    const { startYear, endYear } = yearWindow(years, choiceOffset, currentYear);
    return { offset: choiceOffset, label: formatYearSpan(startYear, endYear, locale) };
  });
}

/** The first year Year Over Year's Custom offers; the server's own lower bound. */
export const YEAR_OVER_YEAR_MIN_YEAR = 1900;
