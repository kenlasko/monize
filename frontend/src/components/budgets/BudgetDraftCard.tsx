'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/Button';
import { CARD_CLASS } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useDateFormat } from '@/hooks/useDateFormat';
import { asBudgetDraftRefusal, budgetDraftApi, type StoredBudgetDraft } from '@/lib/budget-wizard-draft';
import { getErrorCode, getErrorMessage } from '@/lib/errors';
import { WIZARD_STEPS } from './utils/wizard-steps';
import { decodeWizardDraft } from './utils/wizard-draft-format';

interface BudgetDraftCardProps {
  draft: StoredBudgetDraft;
  /** The person asked for a new budget: discarding the draft starts one. */
  startsNew?: boolean;
  isResuming?: boolean;
  onResume: () => void;
  /** Reads the draft again: it was discarded, or is not what the card shows. */
  onDiscarded: () => void;
}

/**
 * The unfinished budget, with the way back to it and the way to be rid of it.
 * A draft this version cannot open says so and is kept until it is discarded.
 */
export function BudgetDraftCard({
  draft,
  startsNew = false,
  isResuming = false,
  onResume,
  onDiscarded,
}: BudgetDraftCardProps) {
  const t = useTranslations('budgets');
  const { formatDateTime } = useDateFormat();
  const [isConfirming, setIsConfirming] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const content = useMemo(() => decodeWizardDraft(draft), [draft]);
  const name = content?.state.budgetName.trim();

  const discard = async () => {
    setIsConfirming(false);
    setIsDiscarding(true);
    try {
      await budgetDraftApi.discard(draft);
      onDiscarded();
    } catch (error) {
      toast.error(getErrorMessage(error, t('wizardDraft.discardFailed')));
      // Another device went on with it: what the card says is out of date.
      if (asBudgetDraftRefusal(getErrorCode(error))) onDiscarded();
      else setIsDiscarding(false);
    }
  };

  return (
    <section
      aria-label={t('wizardDraft.card.title')}
      className={`${CARD_CLASS} mb-6 flex flex-wrap items-center justify-between gap-4 p-4 sm:p-6`}
    >
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
          {t('wizardDraft.card.title')}
        </h2>
        {content && (
          <p className="text-sm text-gray-700 dark:text-gray-200">
            {t('wizardDraft.card.where', {
              name: name || t('wizardDraft.card.unnamed'),
              step: content.step + 1,
              total: WIZARD_STEPS.length,
              stepName: t(`wizard.steps.${WIZARD_STEPS[content.step]}`),
            })}
          </p>
        )}
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {t('wizardDraft.savedAt', { when: formatDateTime(draft.updatedAt) })}
        </p>
        {!content && (
          <p className="mt-2 text-sm text-amber-800 dark:text-amber-200">
            {t('wizardDraft.card.incompatible')}
          </p>
        )}
      </div>
      <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
        {content && (
          <Button onClick={onResume} isLoading={isResuming} disabled={isDiscarding}>
            {t('wizardDraft.card.resume')}
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() => setIsConfirming(true)}
          isLoading={isDiscarding}
          disabled={isResuming}
        >
          {startsNew ? t('wizardDraft.card.discardAndStart') : t('wizardDraft.card.discard')}
        </Button>
      </div>
      <ConfirmDialog
        isOpen={isConfirming}
        title={t('wizardDraft.confirm.title')}
        message={t('wizardDraft.confirm.message')}
        confirmLabel={t('wizardDraft.confirm.confirm')}
        onConfirm={discard}
        onCancel={() => setIsConfirming(false)}
      />
    </section>
  );
}
