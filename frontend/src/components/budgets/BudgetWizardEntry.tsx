'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { accountsApi } from '@/lib/accounts';
import { budgetsApi } from '@/lib/budgets';
import type { StoredBudgetDraft } from '@/lib/budget-wizard-draft';
import { categoriesApi } from '@/lib/categories';
import { BudgetDraftCard } from './BudgetDraftCard';
import { BudgetWizard, type BudgetWizardProps, type ResumedWizard } from './BudgetWizard';
import { useBudgetDraft, useCanDraftBudget } from './useBudgetDraft';
import { decodeWizardDraft } from './utils/wizard-draft-format';
import { missingReferences } from './utils/wizard-draft-references';

type BudgetWizardEntryProps = Pick<
  BudgetWizardProps,
  'onComplete' | 'onCancel' | 'defaultCurrency' | 'accounts'
> & {
  /** The person already chose to go on with their draft. */
  resume?: boolean;
};

/**
 * The way into the Create Budget wizard: a new one, or the draft the person
 * left. With a draft and no choice made yet, it asks which.
 */
export function BudgetWizardEntry({ resume = false, onCancel: leave, onComplete, ...props }: BudgetWizardEntryProps) {
  const t = useTranslations('budgets');
  const tc = useTranslations('common');
  const canDraft = useCanDraftBudget();
  const { lookup, reload } = useBudgetDraft();
  const [wantsDraft, setWantsDraft] = useState(resume);

  // The list this returns to must not be an older copy than the draft's fate.
  const leaving = (then: () => void) => () => {
    budgetsApi.forgetCached();
    then();
  };
  const onCancel = leaving(leave);
  const wizard = { ...props, onComplete: leaving(onComplete) };

  const openSaved = useCallback(() => {
    setWantsDraft(true);
    reload();
  }, [reload]);

  if (lookup.phase === 'loading') return <LoadingSpinner text={t('wizardDraft.looking')} />;
  if (lookup.phase === 'failed') {
    return (
      <EntryFailure message={t('wizardDraft.lookupFailed')} onRetry={reload} onCancel={onCancel} />
    );
  }

  const { draft } = lookup;
  if (!draft && wantsDraft) return <DraftGone onLeave={onCancel} />;
  if (!draft) {
    return (
      <BudgetWizard {...wizard} onCancel={onCancel} autosave={canDraft} onOpenSaved={openSaved} />
    );
  }
  if (wantsDraft && decodeWizardDraft(draft)) {
    return (
      <ResumedBudgetWizard
        key={`${draft.id}:${draft.revision}`}
        draft={draft}
        {...wizard}
        onCancel={onCancel}
        onOpenSaved={openSaved}
      />
    );
  }
  return (
    <>
      <BudgetDraftCard
        draft={draft}
        startsNew
        onResume={() => setWantsDraft(true)}
        onDiscarded={() => {
          setWantsDraft(false);
          reload();
        }}
      />
      <Button variant="outline" onClick={onCancel}>
        {tc('cancel')}
      </Button>
    </>
  );
}

/** Another tab or device used or discarded the draft that was asked for. */
function DraftGone({ onLeave }: { onLeave: () => void }) {
  const t = useTranslations('budgets');
  return (
    <div role="alert" className="space-y-4 text-sm text-gray-700 dark:text-gray-200">
      <p>{t('wizardDraft.refused.BUDGET_DRAFT_GONE')}</p>
      <Button onClick={onLeave}>{t('wizardDraft.goToBudgets')}</Button>
    </div>
  );
}

function EntryFailure({
  message,
  onRetry,
  onCancel,
}: {
  message: string;
  onRetry: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations('budgets');
  const tc = useTranslations('common');
  return (
    <div role="alert" className="space-y-4 text-sm text-gray-700 dark:text-gray-200">
      <p>{message}</p>
      <div className="flex gap-3">
        <Button variant="outline" onClick={onCancel}>
          {tc('cancel')}
        </Button>
        <Button onClick={onRetry}>{t('wizardDraft.retry')}</Button>
      </div>
    </div>
  );
}

/**
 * Reads the current categories and accounts before the draft opens, so what it
 * names that is gone is known from the first screen. A failed read is said to
 * be one: taken for an empty list it would call every line gone.
 */
function ResumedBudgetWizard({
  draft,
  onCancel,
  ...wizard
}: Omit<BudgetWizardProps, 'autosave' | 'resumed'> & { draft: StoredBudgetDraft }) {
  const t = useTranslations('budgets');
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ attempt: number; resumed: ResumedWizard | null } | null>(
    null,
  );

  useEffect(() => {
    let superseded = false;
    Promise.all([
      categoriesApi.getAllFresh(),
      // With the closed ones, which are told apart from those that are gone.
      accountsApi.getAllFresh(true),
      // A transfer can go to an account somebody shares, which is not listed.
      accountsApi.getTransferCandidates(),
    ])
      .then(([categories, own, shared]): ResumedWizard | null => {
        const content = decodeWizardDraft(draft);
        if (!content) return null;
        return {
          ...content,
          draft: { id: draft.id, revision: draft.revision, updatedAt: draft.updatedAt },
          missing: missingReferences(content.state, categories, [...shared, ...own]),
        };
      })
      .catch(() => null)
      .then((resumed) => {
        if (!superseded) setAnswer({ attempt, resumed });
      });
    return () => {
      superseded = true;
    };
  }, [attempt, draft]);

  if (answer?.attempt !== attempt) return <LoadingSpinner text={t('wizardDraft.opening')} />;
  if (!answer.resumed) {
    return (
      <EntryFailure
        message={t('wizardDraft.openFailed')}
        onRetry={() => setAttempt((previous) => previous + 1)}
        onCancel={onCancel}
      />
    );
  }
  return <BudgetWizard {...wizard} onCancel={onCancel} autosave resumed={answer.resumed} />;
}
