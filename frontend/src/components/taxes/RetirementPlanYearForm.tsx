'use client';

import { MutableRefObject, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { DateInput } from '@/components/ui/DateInput';
import { FormActions } from '@/components/ui/FormActions';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useFormDirtyNotify } from '@/hooks/useFormDirtyNotify';
import { getErrorMessage } from '@/lib/errors';
import { entryDecimalPlaces } from '@/lib/format';
import {
  defaultDeadline,
  storedDeadlinesOf,
  weekendSuggestion,
  windowOf,
} from '@/lib/retirement-plan-window';
import type { PutRetirementPlanYearData, RetirementPlan } from '@/types/retirement-plan';

interface RetirementPlanYearFormProps {
  plan: RetirementPlan;
  taxYear: number;
  /** Rejects on failure; the form shows the message and stays open. */
  onSubmit: (data: PutRetirementPlanYearData) => Promise<void>;
  onCancel: () => void;
  onDirtyChange?: (isDirty: boolean) => void;
  submitRef?: MutableRefObject<(() => void) | null>;
}

/**
 * One plan year's own deadline and one amount per limit. The fields load what
 * is stored and a save sends only what was changed, so a figure entered
 * elsewhere since the page loaded is never overwritten: an emptied deadline is
 * the plan's default, an emptied amount is `null` (the figure is deleted) and
 * a 0 is a real figure.
 */
export function RetirementPlanYearForm({
  plan,
  taxYear,
  onSubmit,
  onCancel,
  onDirtyChange,
  submitRef,
}: RetirementPlanYearFormProps) {
  const t = useTranslations('taxes.retirement.yearForm');
  const { formatDate } = useDateFormat();
  const storedDeadline = plan.years.find((y) => y.taxYear === taxYear)?.deadline ?? null;
  const [deadline, setDeadline] = useState(storedDeadline ?? '');
  const [storedAmounts] = useState<Record<string, number | undefined>>(() =>
    Object.fromEntries(
      plan.limits.map((limit) => [limit.id, limit.years.find((y) => y.taxYear === taxYear)?.amount]),
    ),
  );
  const [amounts, setAmounts] = useState(storedAmounts);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const decimalPlaces = entryDecimalPlaces(plan.currencyCode);
  const defaultDay = defaultDeadline(plan, taxYear);
  // Offered only where nothing is stored, and never filled in by itself (decision 4).
  const suggestion = storedDeadline === null ? weekendSuggestion(plan, taxYear) : null;

  const stored = new Map(storedDeadlinesOf(plan.years));
  if (deadline === '') stored.delete(taxYear);
  else stored.set(taxYear, deadline);
  const window = windowOf(plan, stored, taxYear);

  const [loadedDeadline] = useState(storedDeadline ?? '');
  const changedLimits = plan.limits.filter((limit) => amounts[limit.id] !== storedAmounts[limit.id]);
  const deadlineChanged = deadline !== loadedDeadline;
  const isDirty = deadlineChanged || changedLimits.length > 0;
  useFormDirtyNotify(isDirty, onDirtyChange);

  const save = async () => {
    if (!isDirty) {
      onCancel();
      return;
    }
    setError(null);
    setIsSubmitting(true);
    try {
      await onSubmit({
        ...(deadlineChanged ? { deadline: deadline === '' ? null : deadline } : {}),
        limits: changedLimits.map((limit) => ({ limitId: limit.id, amount: amounts[limit.id] ?? null })),
      });
    } catch (submitError) {
      setError(getErrorMessage(submitError, t('saveFailed')));
    } finally {
      setIsSubmitting(false);
    }
  };

  // The unsaved-changes dialog's Save runs the same save as the button.
  useEffect(() => {
    if (!submitRef) return undefined;
    submitRef.current = () => void save();
    return () => {
      submitRef.current = null;
    };
  });

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void save();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      <p className="text-sm text-gray-600 dark:text-gray-400">
        {t('intro', { plan: plan.name, year: String(taxYear) })}
      </p>

      <div className="space-y-1.5">
        <DateInput
          label={t('deadline')}
          value={deadline}
          onDateChange={setDeadline}
        />
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {t('deadlineHelp', { date: formatDate(defaultDay) })}
        </p>
        {suggestion !== null && deadline !== suggestion && (
          <div className="space-y-1">
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {t('weekendNote', { date: formatDate(defaultDay) })}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto"
              onClick={() => setDeadline(suggestion)}
            >
              {t('useSuggestion', { date: formatDate(suggestion) })}
            </Button>
          </div>
        )}
        <p className="text-sm text-gray-700 dark:text-gray-300" data-testid="entered-window">
          {t('window', { start: formatDate(window.startDate), end: formatDate(window.endDate) })}
        </p>
      </div>

      {plan.limits.map((limit) => (
        <div key={limit.id} className="space-y-1">
          <CurrencyInput
            label={t('amount', { limit: limit.name, currency: plan.currencyCode })}
            decimalPlaces={decimalPlaces}
            allowNegative={false}
            value={amounts[limit.id]}
            onChange={(value) => setAmounts((prev) => ({ ...prev, [limit.id]: value }))}
          />
          <p className="text-xs text-gray-500 dark:text-gray-400">
            {limit.roomMode === 'CUMULATIVE' ? t('cumulativeHelp') : t('totalHelp')}
          </p>
        </div>
      ))}

      {error && (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">
          {error}
        </p>
      )}

      <FormActions onCancel={onCancel} isSubmitting={isSubmitting} fillOnPhone />
    </form>
  );
}
