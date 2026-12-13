'use client';

import { useCallback, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Select } from '@/components/ui/Select';
import { TOUR_ANCHORS, tourAnchor } from '@/lib/tours/anchors';
import { monthName } from '@/lib/custom-recurrence-label';
import { lastTaxYearStartDay } from '@/lib/tax-summary';
import type { UpdatePreferencesData } from '@/types/auth';

const MONTH_NUMBERS = Array.from({ length: 12 }, (_, i) => i + 1);

interface TaxYearStart {
  month: number;
  day: number;
}

interface TaxYearStartFieldProps {
  initialMonth: number;
  initialDay: number;
  /** The settings screen's optimistic save: send the patch, revert on failure. */
  commit: (patch: UpdatePreferencesData, revert: () => void) => void;
}

/**
 * The tax year's start month and day. The day picker offers only the days the
 * chosen month has (29 for February), so no impossible date such as 31
 * February can be picked; moving to a shorter month with a later day selected
 * pulls the day back to that month's last day and saves both in one request.
 */
export function TaxYearStartField({ initialMonth, initialDay, commit }: TaxYearStartFieldProps) {
  const t = useTranslations('settings.preferences');
  const locale = useLocale();
  const [value, setValue] = useState<TaxYearStart>({ month: initialMonth, day: initialDay });

  const lastDay = lastTaxYearStartDay(value.month);
  // A row saved before the picker was limited may hold a day past its month's
  // length; the server already reads that as the month's last day, so show it so.
  const shownDay = Math.min(value.day, lastDay);

  const save = useCallback(
    (next: TaxYearStart) => {
      const patch: UpdatePreferencesData = {};
      if (next.month !== value.month) patch.taxYearStartMonth = next.month;
      if (next.day !== value.day) patch.taxYearStartDay = next.day;
      if (Object.keys(patch).length === 0) return;
      const previous = value;
      setValue(next);
      commit(patch, () => setValue(previous));
    },
    [commit, value],
  );

  return (
    <fieldset {...tourAnchor(TOUR_ANCHORS.settingsTaxYearStart)}>
      <legend className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
        {t('taxYearStartLabel')}
      </legend>
      <div className="grid grid-cols-2 gap-3">
        <Select
          id="tax-year-start-month"
          aria-label={t('taxYearStartMonthLabel')}
          options={MONTH_NUMBERS.map((m) => ({ value: String(m), label: monthName(m, locale) }))}
          value={String(value.month)}
          onChange={(e) => {
            const month = Number(e.target.value);
            save({ month, day: Math.min(value.day, lastTaxYearStartDay(month)) });
          }}
        />
        <Select
          id="tax-year-start-day"
          aria-label={t('taxYearStartDayLabel')}
          options={Array.from({ length: lastDay }, (_, i) => ({
            value: String(i + 1),
            label: String(i + 1),
          }))}
          value={String(shownDay)}
          onChange={(e) => save({ month: value.month, day: Number(e.target.value) })}
        />
      </div>
      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('taxYearStartHelp')}</p>
    </fieldset>
  );
}
