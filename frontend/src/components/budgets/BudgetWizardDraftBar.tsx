'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { useDateFormat } from '@/hooks/useDateFormat';
import type { DraftStatus } from './utils/wizard-draft-saver';

const NOTICE_CLASS =
  'flex flex-wrap items-center justify-between gap-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200';

interface BudgetWizardDraftBarProps {
  status: DraftStatus;
  isExiting: boolean;
  onSaveAndExit: () => void;
  onRetry: () => void;
  /** Opens the draft as the server holds it now, in place of this one. */
  onOpenSaved: () => void;
  /** Leaves for the Budgets page: the draft is gone. */
  onLeave: () => void;
}

/**
 * Whether the wizard's work is saved, on every step, and the way to leave it
 * for later. A refused draft says what happened and offers the one way on.
 */
export function BudgetWizardDraftBar({
  status,
  isExiting,
  onSaveAndExit,
  onRetry,
  onOpenSaved,
  onLeave,
}: BudgetWizardDraftBarProps) {
  const t = useTranslations('budgets');
  const { formatDateTime } = useDateFormat();

  if (status.refusal) {
    const gone = status.refusal === 'BUDGET_DRAFT_GONE';
    return (
      <div role="alert" className={`${NOTICE_CLASS} mb-6`}>
        <span className="min-w-0 flex-1 basis-64">{t(`wizardDraft.refused.${status.refusal}`)}</span>
        <Button size="sm" variant="outline" onClick={gone ? onLeave : onOpenSaved}>
          {gone ? t('wizardDraft.goToBudgets') : t('wizardDraft.openSaved')}
        </Button>
      </div>
    );
  }

  if (!status.hasWork) return null;

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      {status.phase === 'failed' ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-700 dark:text-red-300">
          <span>{t('wizardDraft.notSaved')}</span>
          <Button size="sm" variant="outline" onClick={onRetry}>
            {t('wizardDraft.retry')}
          </Button>
        </div>
      ) : (
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {status.savedAt && status.phase === 'saved'
            ? t('wizardDraft.savedAt', { when: formatDateTime(status.savedAt) })
            : t('wizardDraft.saving')}
        </p>
      )}
      <Button
        size="sm"
        variant="outline"
        className="w-full sm:w-auto"
        onClick={onSaveAndExit}
        isLoading={isExiting}
      >
        {t('wizardDraft.saveAndExit')}
      </Button>
    </div>
  );
}
