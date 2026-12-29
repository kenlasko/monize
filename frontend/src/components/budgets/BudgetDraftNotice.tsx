'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { BudgetDraftCard } from './BudgetDraftCard';
import { useBudgetDraft } from './useBudgetDraft';

/** The Budgets page's offer to go on with an unfinished budget, when there is one. */
export function BudgetDraftNotice({ onResume }: { onResume: () => void }) {
  const t = useTranslations('budgets');
  const { lookup, reload } = useBudgetDraft();

  if (lookup.phase === 'loading') return null;
  if (lookup.phase === 'failed') {
    return (
      <div role="status" className="mb-6 flex flex-wrap items-center gap-3 text-sm text-gray-600 dark:text-gray-300">
        <span>{t('wizardDraft.lookupFailed')}</span>
        <Button size="sm" variant="outline" onClick={reload}>
          {t('wizardDraft.retry')}
        </Button>
      </div>
    );
  }
  if (!lookup.draft) return null;
  return <BudgetDraftCard draft={lookup.draft} onResume={onResume} onDiscarded={reload} />;
}
