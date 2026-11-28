import { useCallback, useMemo, useState } from 'react';
import { useLocale } from 'next-intl';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import type { ReportPeriodNav } from '@/hooks/useReportPeriod';
import type { YearOverYearWindowParams } from '@/lib/built-in-reports';
import {
  YEAR_OVER_YEAR_MIN_YEAR,
  formatYearSpan,
  yearWindow,
  yearWindowChoices,
} from '@/lib/report-period';
import { useFirstDataYear } from '@/hooks/useFirstDataYear';

/** The presets Year Over Year offers, each a count of whole calendar years. */
export const YEAR_OVER_YEAR_RANGES = ['2y', '3y', '4y', '5y', 'all'] as const;

const YEARS_OF: Readonly<Record<string, number>> = { '2y': 2, '3y': 3, '4y': 4, '5y': 5 };

/**
 * Year Over Year's window: a preset of N calendar years ending this year and
 * stepped one year per chevron click, All Time, or a Custom pair of years.
 * Choosing a preset returns to the current window.
 */
export function useYearOverYearWindow() {
  const today = useFinancialToday();
  const currentYear = Number(today.slice(0, 4));
  const locale = useLocale();
  const [range, setRangeState] = useState('2y');
  const [offset, setOffsetState] = useState(0);
  const [customStartYear, setCustomStartYear] = useState(currentYear - 1);
  const [customEndYear, setCustomEndYear] = useState(currentYear);
  const { firstYear, request: requestFirstYear } = useFirstDataYear();

  const setRange = useCallback((next: string) => {
    setRangeState(next);
    setOffsetState(0);
  }, []);
  const onOffsetChange = useCallback((next: number) => setOffsetState(Math.min(0, Math.trunc(next))), []);

  const years = YEARS_OF[range];
  const request = useMemo<YearOverYearWindowParams>(() => {
    if (range === 'all') return { allTime: true, endYear: currentYear };
    if (range === 'custom') return { startYear: customStartYear, endYear: customEndYear };
    const { endYear } = yearWindow(years, offset, currentYear);
    return { yearsToCompare: years, endYear };
  }, [range, years, offset, currentYear, customStartYear, customEndYear]);

  const periodNav = useMemo<ReportPeriodNav | undefined>(() => {
    if (!years) return undefined;
    const { startYear, endYear } = yearWindow(years, offset, currentYear);
    return {
      offset,
      onOffsetChange,
      label: formatYearSpan(startYear, endYear, locale),
      choices: yearWindowChoices(years, offset, currentYear, locale, firstYear),
      onOpen: requestFirstYear,
      canStepBack: yearWindow(years, offset - 1, currentYear).startYear >= YEAR_OVER_YEAR_MIN_YEAR,
    };
  }, [years, offset, onOffsetChange, currentYear, locale, firstYear, requestFirstYear]);

  /** Custom with its years reversed is not a window: nothing is asked. */
  const isValid = range !== 'custom' || customStartYear <= customEndYear;

  return {
    range,
    setRange,
    request,
    isValid,
    periodNav,
    currentYear,
    customStartYear,
    setCustomStartYear,
    customEndYear,
    setCustomEndYear,
  };
}
