'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useWatch, type UseFormReturn } from 'react-hook-form';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { formatMonthDay, monthName } from '@/lib/custom-recurrence-label';
import { daysInMonth } from '@/lib/helpers/days-in-month';
import { planYearOf, type RetirementPlanFormValues } from '@/lib/retirement-plan-form';
import { storedDeadlinesOf, windowOf, type PlanDeadlineDefaults } from '@/lib/retirement-plan-window';
import type { RetirementPlan } from '@/types/retirement-plan';

/** The two deadlines most plans have, each one press away. */
const CALENDAR_YEAR: PlanDeadlineDefaults = { deadlineMonth: 12, deadlineDay: 31, deadlineYearOffset: 0 };
const FIRST_OF_MARCH: PlanDeadlineDefaults = { deadlineMonth: 3, deadlineDay: 1, deadlineYearOffset: 1 };

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);
/** A leap year, so 29 February can be chosen; the server clamps it in the others. */
const LEAP_YEAR = 2024;

interface RetirementPlanFormDeadlineProps {
  form: UseFormReturn<RetirementPlanFormValues>;
  plan?: RetirementPlan;
}

/**
 * The last day a contribution counts for a tax year (spec decision 3), with
 * the window it gives for the plan year today falls in.
 */
export function RetirementPlanFormDeadline({ form, plan }: RetirementPlanFormDeadlineProps) {
  const t = useTranslations('taxes.retirementForm.deadline');
  const locale = useLocale();
  const today = useFinancialToday();
  const { formatDate } = useDateFormat();
  const { control, setValue } = form;
  const [deadlineMonth, deadlineDay, deadlineYearOffset] = useWatch({
    control,
    name: ['deadlineMonth', 'deadlineDay', 'deadlineYearOffset'],
  });

  const change = (next: PlanDeadlineDefaults) => {
    setValue('deadlineMonth', next.deadlineMonth, { shouldDirty: true });
    setValue('deadlineDay', next.deadlineDay, { shouldDirty: true });
    setValue('deadlineYearOffset', next.deadlineYearOffset, { shouldDirty: true });
  };
  const current: PlanDeadlineDefaults = { deadlineMonth, deadlineDay, deadlineYearOffset };
  const stored = storedDeadlinesOf(plan?.years ?? []);
  const year = planYearOf(current, stored, today);
  const window = windowOf(current, stored, year);
  // A stored day past the month's end (31 February) is clamped by the server
  // and stays what the field shows.
  const dayCount = Math.max(daysInMonth(LEAP_YEAR, deadlineMonth), deadlineDay);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => change(CALENDAR_YEAR)}>
          {t('calendarYear')}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => change(FIRST_OF_MARCH)}>
          {t('nextYearDay', { date: formatMonthDay('03-01', locale) })}
        </Button>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Select
          id="retirement-plan-deadline-month"
          label={t('month')}
          options={MONTHS.map((month) => ({ value: String(month), label: monthName(month, locale) }))}
          value={String(deadlineMonth)}
          onChange={(event) => {
            const month = Number(event.target.value);
            change({
              ...current,
              deadlineMonth: month,
              deadlineDay: Math.min(deadlineDay, daysInMonth(LEAP_YEAR, month)),
            });
          }}
        />
        <Select
          id="retirement-plan-deadline-day"
          label={t('day')}
          options={Array.from({ length: dayCount }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
          value={String(deadlineDay)}
          onChange={(event) => change({ ...current, deadlineDay: Number(event.target.value) })}
        />
        <div className="col-span-2">
          <Select
            id="retirement-plan-deadline-offset"
            label={t('offset')}
            options={[
              { value: '0', label: t('offsetSame') },
              { value: '1', label: t('offsetNext') },
            ]}
            value={String(deadlineYearOffset)}
            onChange={(event) => change({ ...current, deadlineYearOffset: event.target.value === '1' ? 1 : 0 })}
          />
        </div>
      </div>
      <p aria-live="polite" className="text-sm text-gray-600 dark:text-gray-400">
        {t('window', {
          year: String(year),
          start: formatDate(window.startDate),
          end: formatDate(window.endDate),
        })}
      </p>
      {(stored.has(year) || stored.has(year - 1)) && (
        <p className="text-xs text-gray-500 dark:text-gray-400">{t('ownDeadlines')}</p>
      )}
    </div>
  );
}
