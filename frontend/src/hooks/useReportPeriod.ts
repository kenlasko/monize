import { useCallback, useMemo, useState } from 'react';
import { useLocale } from 'next-intl';
import { useDateRange } from '@/hooks/useDateRange';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { usePreferencesStore } from '@/store/preferencesStore';
import type { WeekStart } from '@/lib/calendar-month';
import {
  formatReportPeriod,
  isSteppablePeriod,
  reportPeriodChoices,
  resolveReportPeriod,
  type ReportPeriodChoice,
} from '@/lib/report-period';

/** What `DateRangeSelector` needs to draw the chevrons and the period dropdown. */
export interface ReportPeriodNav {
  /** 0 for the period holding today, negative for earlier ones. */
  offset: number;
  onOffsetChange: (offset: number) => void;
  /** The selected period's caption ("Sep - Nov 2026"). */
  label: string;
  /** The periods the dropdown lists, newest first. */
  choices: readonly ReportPeriodChoice[];
}

interface UseReportPeriodOptions {
  /** Which preset is selected by default. */
  defaultRange: string;
  /** Persists the chosen preset and custom dates (`useDateRange`); the step offset is not kept. */
  storageKey?: string;
}

/**
 * A report's period: a preset, a chevron offset from the current period, and
 * the custom dates. The shape `useDateRange` returns, with `resolvedRange`
 * calendar-aligned (`lib/report-period.ts`) and `periodNav` to hand to
 * `DateRangeSelector`. Choosing a preset returns to the current period.
 */
export function useReportPeriod({ defaultRange, storageKey }: UseReportPeriodOptions) {
  const base = useDateRange({ defaultRange, storageKey });
  const { dateRange, setDateRange: setBaseRange, startDate, endDate } = base;
  const today = useFinancialToday();
  const locale = useLocale();
  const weekStartsOn = (usePreferencesStore((s) => s.preferences?.weekStartsOn) ?? 1) as WeekStart;
  const [offset, setOffset] = useState(0);

  const setDateRange = useCallback(
    (range: string) => {
      setBaseRange(range);
      setOffset(0);
    },
    [setBaseRange],
  );

  const onOffsetChange = useCallback((next: number) => setOffset(Math.min(0, Math.trunc(next))), []);

  const resolvedRange = useMemo(
    () => resolveReportPeriod(dateRange, offset, { today, weekStartsOn, startDate, endDate }),
    [dateRange, offset, today, weekStartsOn, startDate, endDate],
  );

  const periodNav = useMemo<ReportPeriodNav | undefined>(() => {
    if (!isSteppablePeriod(dateRange)) return undefined;
    return {
      offset,
      onOffsetChange,
      label: formatReportPeriod(dateRange, resolvedRange, locale),
      choices: reportPeriodChoices(dateRange, offset, { today, weekStartsOn, locale }),
    };
  }, [dateRange, offset, onOffsetChange, resolvedRange, locale, today, weekStartsOn]);

  return { ...base, setDateRange, resolvedRange, offset, setOffset: onOffsetChange, periodNav };
}
