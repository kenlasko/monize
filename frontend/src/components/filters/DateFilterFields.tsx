'use client';

import { useTranslations } from 'next-intl';
import { DateInput } from '@/components/ui/DateInput';
import type { PeriodFilter } from '@/lib/period-filter';
import { TIME_PERIOD_OPTIONS } from '@/lib/time-periods';
import { FilterChoices } from './FilterChoices';
import { ReversedRange } from './ReversedRange';

// "Select period" and "Custom" say nothing here: no button pressed is a range
// of the reader's own, and All Dates is no date filter, which is "Any" here.
const PERIODS = TIME_PERIOD_OPTIONS.filter((o) => o.value !== '' && o.value !== 'custom');

interface DateFilterFieldsProps {
  value: PeriodFilter;
  onChange: (patch: Partial<Required<PeriodFilter>>) => void;
}

/**
 * A named period, or a range of the reader's own. A period follows the calendar;
 * pressing the one that is on takes it off.
 */
export function DateFilterFields({ value, onChange }: DateFilterFieldsProps) {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  const startDate = value.startDate ?? '';
  const endDate = value.endDate ?? '';
  const setDate = (name: 'startDate' | 'endDate', date: string) =>
    onChange({ startDate, endDate, [name]: date, timePeriod: 'custom' });
  return (
    <div className="space-y-4">
      <FilterChoices
        ariaLabel={t('filter.names.date')}
        options={PERIODS.map(({ value: period, labelKey }) => ({
          value: period,
          label: period === 'all_dates' ? tc('filters.any') : t(labelKey),
        }))}
        neutral="all_dates"
        isPressed={(period) =>
          period === 'all_dates' ? !startDate && !endDate : value.timePeriod === period
        }
        onChoose={(period) => {
          const none = period === 'all_dates' || period === value.timePeriod;
          onChange({ timePeriod: none ? '' : period, startDate: '', endDate: '' });
        }}
      />
      {/* Side by side, the fields are a digit too narrow for a whole date at
          their usual size. */}
      <div className="grid grid-cols-2 gap-3">
        <DateInput
          className="pr-9! text-sm!"
          label={t('filter.fields.startDate')}
          value={startDate}
          onDateChange={(date) => setDate('startDate', date)}
          onChange={(e) => setDate('startDate', e.target.value)}
        />
        <DateInput
          className="pr-9! text-sm!"
          label={t('filter.fields.endDate')}
          value={endDate}
          onDateChange={(date) => setDate('endDate', date)}
          onChange={(e) => setDate('endDate', e.target.value)}
        />
      </div>
      {startDate !== '' && endDate !== '' && startDate > endDate && (
        <ReversedRange
          message={t('filter.datesReversed')}
          onSwap={() => onChange({ startDate: endDate, endDate: startDate, timePeriod: 'custom' })}
        />
      )}
    </div>
  );
}
