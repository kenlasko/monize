import { useCallback, useEffect, useState } from 'react';
import { budgetDraftApi, type StoredBudgetDraft } from '@/lib/budget-wizard-draft';
import { useAuthStore } from '@/store/authStore';

export type BudgetDraftLookup =
  | { phase: 'loading' }
  | { phase: 'failed' }
  /** `draft` is null when there is none. */
  | { phase: 'ready'; draft: StoredBudgetDraft | null };

/** Whether this person keeps drafts: a delegate reads budgets and makes none. */
export function useCanDraftBudget(): boolean {
  return useAuthStore((state) => !state.actingAsUserId);
}

/** The person's unfinished budget, read again on `reload`. */
export function useBudgetDraft(): { lookup: BudgetDraftLookup; reload: () => void } {
  const canDraft = useCanDraftBudget();
  const [request, setRequest] = useState(0);
  // Kept with the request it answers, so a reload shows as one.
  const [answer, setAnswer] = useState<{ request: number; lookup: BudgetDraftLookup } | null>(null);

  useEffect(() => {
    if (!canDraft) return;
    let superseded = false;
    budgetDraftApi.get().then(
      (draft) => {
        if (!superseded) setAnswer({ request, lookup: { phase: 'ready', draft } });
      },
      () => {
        if (!superseded) setAnswer({ request, lookup: { phase: 'failed' } });
      },
    );
    return () => {
      superseded = true;
    };
  }, [canDraft, request]);

  const reload = useCallback(() => setRequest((previous) => previous + 1), []);
  if (!canDraft) return { lookup: { phase: 'ready', draft: null }, reload };
  return { lookup: answer?.request === request ? answer.lookup : { phase: 'loading' }, reload };
}
