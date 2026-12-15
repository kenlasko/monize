import { useCallback, useMemo } from 'react';
import { useReportState } from '@/hooks/useReportState';
import { useLocale } from 'next-intl';
import { useDateRange } from '@/hooks/useDateRange';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { usePreferencesStore } from '@/store/preferencesStore';
import { useFirstDataYear } from '@/hooks/useFirstDataYear';
import type { WeekStart } from '@/lib/calendar-month';
import {
  formatReportPeriod,
  isSteppablePeriod,
  reportPeriodChoices,
  reportPeriodStep,
  resolveReportPeriod,
  REPORT_PERIOD_MIN_DATE,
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
  /** Called when the dropdown opens: a yearly list then learns how far back data goes. */
  onOpen?: () => void;
  /** `false` when the period before this one would open before 1900. */
  canStepBack?: boolean;
}

interface UseReportPeriodOptions {
  /** Which preset is selected by default. */
  defaultRange: string;
  /** Persists the chosen preset and custom dates (`useDateRange`); the step offset is not kept. */
  storageKey?: string;
  /** `month` for a report that buckets by calendar month (`ReportPeriodOptions.alignment`). */
  alignment?: 'day' | 'month';
}

/**
 * A report's period: a preset, a chevron offset from the current period, and
 * the custom dates. The shape `useDateRange` returns, with `resolvedRange`
 * calendar-aligned (`lib/report-period.ts`) and `periodNav` to hand to
 * `DateRangeSelector`. Choosing a preset returns to the current period.
 */
export function useReportPeriod({ defaultRange, storageKey, alignment = 'day' }: UseReportPeriodOptions) {
  const base = useDateRange({ defaultRange, storageKey });
  const { dateRange, setDateRange: setBaseRange, startDate, endDate } = base;
  const today = useFinancialToday();
  const locale = useLocale();
  const weekStartsOn = (usePreferencesStore((s) => s.preferences?.weekStartsOn) ?? 1) as WeekStart;
  const [offset, setOffset] = useReportState(`report-period-offset:${storageKey ?? 'default'}`, 0);
  const { firstYear, request: requestFirstYear } = useFirstDataYear();

  const setDateRange = useCallback(
    (range: string) => {
      setBaseRange(range);
      setOffset(0);
    },
    [setBaseRange, setOffset],
  );

  const onOffsetChange = useCallback((next: number) => setOffset(Math.min(0, Math.trunc(next))), [setOffset]);

  const resolvedRange = useMemo(
    () => resolveReportPeriod(dateRange, offset, { today, weekStartsOn, startDate, endDate, alignment }),
    [dateRange, offset, today, weekStartsOn, startDate, endDate, alignment],
  );

  const periodNav = useMemo<ReportPeriodNav | undefined>(() => {
    if (!isSteppablePeriod(dateRange)) return undefined;
    return {
      offset,
      onOffsetChange,
      label: formatReportPeriod(dateRange, resolvedRange, locale),
      choices: reportPeriodChoices(dateRange, offset, { today, weekStartsOn, locale, firstYear, alignment }),
      onOpen: reportPeriodStep(dateRange) === 'year' ? requestFirstYear : undefined,
      canStepBack:
        resolveReportPeriod(dateRange, offset - 1, { today, weekStartsOn, alignment }).start >=
        REPORT_PERIOD_MIN_DATE,
    };
  }, [dateRange, offset, onOffsetChange, resolvedRange, locale, today, weekStartsOn, firstYear, requestFirstYear, alignment]);

  return { ...base, setDateRange, resolvedRange, offset, setOffset: onOffsetChange, periodNav };
}
