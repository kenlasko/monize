import { useMemo } from 'react';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { withResolvedDates, type PeriodFilter, type WeekStart } from '@/lib/period-filter';
import { usePreferencesStore } from '@/store/preferencesStore';

/** The filters with a named period as the dates it means today, for the reader's own week. */
export function useResolvedPeriod<T extends PeriodFilter>(filters: T): T {
  const weekStartsOn = (usePreferencesStore((s) => s.preferences?.weekStartsOn) ?? 1) as WeekStart;
  const today = useFinancialToday();
  return useMemo(
    () => withResolvedDates(filters, weekStartsOn, today),
    [filters, weekStartsOn, today],
  );
}
