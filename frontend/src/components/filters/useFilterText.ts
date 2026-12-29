'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useDateFormat } from '@/hooks/useDateFormat';
import { isNamedPeriod, type PeriodFilter } from '@/lib/period-filter';
import { TIME_PERIOD_OPTIONS } from '@/lib/time-periods';

/** One filter in words: what its chip, its section and a saved filter's summary say. */
export interface FilterText {
  name: string;
  label: string;
  value: string;
}

/** The wording every surface's filters share. */
export function useFilterText() {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const { formatDate } = useDateFormat();
  return useMemo(
    () => ({
      /** "Visa Rewards +1"; how many there are while their names are not loaded. */
      brief(names: readonly string[], total = names.length): string {
        if (names.length === 0) return tc('multiSelect.selectedCount', { count: total });
        return total > 1 ? tc('filters.andMore', { first: names[0], count: total - 1 }) : names[0];
      },
      /** "Last Month", or the dates typed. */
      date({ timePeriod, startDate, endDate }: PeriodFilter): string {
        if (isNamedPeriod(timePeriod)) {
          const option = TIME_PERIOD_OPTIONS.find((o) => o.value === timePeriod);
          if (option) return t(option.labelKey);
        }
        if (startDate && endDate) {
          return startDate === endDate
            ? formatDate(startDate)
            : t('filter.values.dateRange', { from: formatDate(startDate), to: formatDate(endDate) });
        }
        if (startDate) return t('filter.values.dateFrom', { date: formatDate(startDate) });
        return endDate ? t('filter.values.dateUntil', { date: formatDate(endDate) }) : '';
      },
      /** A whole set in one line: a saved filter, under its name. */
      summary(filters: readonly FilterText[], search = ''): string {
        const parts = filters.map(({ label, value }) => tc('filters.labelled', { label, value }));
        if (search) parts.push(tc('filters.rowsContaining', { text: search }));
        return parts.join(tc('filters.separator'));
      },
    }),
    [t, tc, formatDate],
  );
}
