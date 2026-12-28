'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { formatList } from '@/lib/custom-recurrence-label';
import { overrideEffectiveAmount } from '@/lib/scheduled-effective-amount';
import type { ScheduleEditImpact } from '@/lib/schedule-edit-impact';
import type { ScheduledTransaction, ScheduledTransactionOverride } from '@/types/scheduled-transaction';
import type { EditedOccurrencesAnswer } from './useEditedOccurrencesQuestion';

type Choice = 'keep' | 'replace';

interface EditedOccurrencesDialogProps {
  schedule: ScheduledTransaction;
  impact: ScheduleEditImpact;
  /** 'back' returns to the form with everything still typed; anything else saves. */
  onAnswer: (answer: EditedOccurrencesAnswer) => void;
}

/**
 * Asked on save when a schedule has occurrences edited on their own that the
 * save does not reach. It lists them and defaults to keeping
 * them; going back loses neither the edits nor what was typed. Mounted only
 * while the question is open, so it always starts on that default.
 */
export function EditedOccurrencesDialog({ schedule, impact, onAnswer }: EditedOccurrencesDialogProps) {
  const t = useTranslations('scheduledTransactions');
  const tc = useTranslations('common');
  const locale = useLocale();
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const [choice, setChoice] = useState<Choice>('keep');
  const { differing, offSchedule } = impact;
  const count = differing.length;

  const statedAmount = (override: ScheduledTransactionOverride): string | null => {
    if (override.amount == null && override.isSplit !== true && !schedule.isInvestment) return null;
    const { amount, currencyCode } = overrideEffectiveAmount(schedule, override);
    return amount === null ? null : formatCurrency(Math.abs(amount), currencyCode);
  };

  const options: { id: Choice; label: string; hint?: string }[] = [
    { id: 'keep', label: t('form.editedOccurrences.keep', { count }) },
    {
      id: 'replace',
      label: t('form.editedOccurrences.replace', { count }),
      hint: t('form.editedOccurrences.replaceHint'),
    },
  ];

  const back = () => onAnswer('back');
  const save = () =>
    onAnswer(choice === 'replace' && count > 0 ? { removeOverrideIds: differing.map((o) => o.id) } : {});

  return (
    <Modal
      isOpen
      onClose={back}
      title={t('form.editedOccurrences.title')}
      maxWidth="lg"
      padding="md"
      pushHistory
      footer={
        <>
          <Button type="button" variant="outline" onClick={back}>
            {tc('cancel')}
          </Button>
          <Button type="button" onClick={save}>
            {t('form.editedOccurrences.save')}
          </Button>
        </>
      }
    >
      {count > 0 && (
        <>
          <p className="text-sm text-gray-700 dark:text-gray-300">
            {t('form.editedOccurrences.message', { count })}
          </p>
          <ul className={`mt-2 max-h-48 overflow-y-auto text-sm ${TABLE_BODY_CLASS}`}>
            {differing.map((override) => (
              <li key={override.id} className="flex items-baseline justify-between gap-4 py-1.5">
                <span className="text-gray-900 dark:text-gray-100">
                  {formatDate(override.overrideDate)}
                  {override.overrideDate !== override.originalDate && (
                    <span className="block text-xs text-gray-500 dark:text-gray-400">
                      {t('occurrencePicker.dateMoved', { date: formatDate(override.originalDate) })}
                    </span>
                  )}
                </span>
                <span className="tabular-nums text-gray-900 dark:text-gray-100">{statedAmount(override)}</span>
              </li>
            ))}
          </ul>
          <fieldset className="mt-4">
            <legend className="text-sm font-medium text-gray-900 dark:text-gray-100">
              {t('form.editedOccurrences.question', { count })}
            </legend>
            <div className="mt-2 space-y-2">
              {options.map((option) => (
                <label key={option.id} className="flex items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="edited-occurrences-choice"
                    value={option.id}
                    checked={choice === option.id}
                    onChange={() => setChoice(option.id)}
                    className="mt-0.5 text-blue-600 focus-visible:ring-blue-500"
                  />
                  <span className="text-gray-700 dark:text-gray-300">
                    {option.label}
                    {option.hint && (
                      <span className="block text-xs text-gray-500 dark:text-gray-400">{option.hint}</span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </>
      )}
      {offSchedule.length > 0 && (
        <p className={`text-sm text-gray-700 dark:text-gray-300 ${count > 0 ? 'mt-4' : ''}`}>
          {t('form.editedOccurrences.offSchedule', {
            count: offSchedule.length,
            dates: formatList(offSchedule.map((o) => formatDate(o.originalDate)), locale),
          })}
        </p>
      )}
    </Modal>
  );
}
