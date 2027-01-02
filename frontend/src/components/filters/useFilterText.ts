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
  /** Every name `value` is short for, where it names only the first of them. */
  full?: string;
}

/** A filter's value, with everything it is short for. */
export type FilterValue = Pick<FilterText, 'value' | 'full'>;

/** The most names a value spells out: a category with everything under it can hold dozens. */
const MAX_NAMES = 25;

/** The wording every surface's filters share. */
export function useFilterText() {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const { formatDate } = useDateFormat();
  return useMemo(() => {
    /** "Visa Rewards +1"; how many there are while their names are not loaded. */
    const brief = (names: readonly string[], total = names.length): string => {
      if (names.length === 0) return tc('multiSelect.selectedCount', { count: total });
      return total > 1 ? tc('filters.andMore', { first: names[0], count: total - 1 }) : names[0];
    };
    return {
      brief,
      /** `brief`, with the names it leaves out for whoever asks: "+3" alone says nothing. */
      named(names: readonly string[], total = names.length): FilterValue {
        const value = brief(names, total);
        if (names.length < 2) return { value };
        const listed = names.slice(0, MAX_NAMES).join(tc('filters.separator'));
        const more = total - Math.min(names.length, MAX_NAMES);
        return {
          value,
          full: more > 0 ? tc('filters.andMore', { first: listed, count: more }) : listed,
        };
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
    };
  }, [t, tc, formatDate]);
}
