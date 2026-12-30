'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { TABLE_BODY_CLASS } from '@/components/ui/Table';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { getErrorMessage } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import { applyRequest, applyStateOf, skippableNow, type WhatIfApplyState } from '@/lib/what-if/apply';
import type { WhatIfChange } from '@/lib/what-if/plan';
import { simulateWhatIf, type WhatIfOutcome } from '@/lib/what-if/simulate';
import type { Account } from '@/types/account';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';
import type { WhatIfChangeText } from './useWhatIfText';
import { useNoticeText } from './WhatIfChangeList';

const logger = createLogger('WhatIfApplyDialog');

interface WhatIfApplyDialogProps {
  /** The switched-on changes. */
  changes: readonly WhatIfChange[];
  schedules: ScheduledTransaction[];
  accounts: Account[];
  describe: (change: WhatIfChange) => WhatIfChangeText;
  onClose: () => void;
  /** Stored: these changes are off the plan, and the schedules have changed. */
  onApplied: (changeIds: string[]) => void;
  /** The schedules are not as this page holds them, or may not be: read them again. */
  onStale: () => void;
  onOpenEditor: (change: WhatIfChange, editor: Extract<WhatIfApplyState, { state: 'editor' }>) => void;
}

/** The HTTP status of a failed request, when it got an answer. */
const statusOf = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } } | null)?.response?.status;

/**
 * Whether the server said no. Without an answer, or with a proxy's word for
 * the server's, the plan may have been stored all the same.
 */
const wasRefused = (status: number | undefined): boolean => status !== undefined && status < 500;

/**
 * "Review and apply" (docs/specs/bills-what-if.md section 8): every switched-on
 * change with what storing it takes. The ticked ones are stored together or not
 * at all (INV-WHATIF-003).
 */
export function WhatIfApplyDialog({
  changes,
  schedules,
  accounts,
  describe,
  onClose,
  onApplied,
  onStale,
  onOpenEditor,
}: WhatIfApplyDialogProps) {
  const t = useTranslations('bills.whatIf');
  const tc = useTranslations('common');
  const noticeText = useNoticeText();
  const today = useFinancialToday();
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [isApplying, setIsApplying] = useState(false);

  const accountsById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const rows = useMemo(() => {
    const { outcomes } = simulateWhatIf(schedules, changes, accountsById);
    return changes.map((change) => {
      const outcome = outcomes.get(change.id);
      const schedule = change.kind === 'new' ? undefined : schedules.find((s) => s.id === change.scheduleId);
      return { change, outcome, schedule, apply: applyStateOf(change, outcome, schedule, accountsById, today) };
    });
  }, [changes, schedules, accountsById, today]);
  const chosen = rows.filter(({ change, apply }) => apply.state === 'ready' && !unticked.has(change.id));

  /** What storing a ready change does that its own words do not say. */
  const sideEffects = (
    change: WhatIfChange,
    outcome: WhatIfOutcome | undefined,
    schedule: ScheduledTransaction | undefined,
  ): string[] => {
    if (!outcome || !schedule || change.kind === 'new') return [];
    if (change.kind === 'occurrences') {
      const later = change.skip ? outcome.slots.length - skippableNow(schedule, outcome.slots, accountsById) : 0;
      return later > 0 ? [t('apply.laterSkips', { count: later })] : [];
    }
    return [
      ...(outcome.keptEdits > 0 ? [t('apply.keptEdits', { count: outcome.keptEdits })] : []),
      ...(outcome.droppedEdits > 0 ? [t('apply.droppedEdits', { count: outcome.droppedEdits })] : []),
      ...(change.amount !== null && schedule.amountIsEstimated ? [t('apply.endsEstimate')] : []),
    ];
  };

  const toggle = (id: string, ticked: boolean) =>
    setUnticked((prev) => new Set(ticked ? [...prev].filter((other) => other !== id) : [...prev, id]));

  const apply = async () => {
    setIsApplying(true);
    try {
      const applied = chosen.map(({ change }) => change);
      await scheduledTransactionsApi.applyWhatIf(applyRequest(schedules, applied, accountsById));
      toast.success(t('apply.done', { count: applied.length }));
      onApplied(applied.map(({ id }) => id));
    } catch (error) {
      logger.error('Failed to apply the What If plan:', error);
      const status = statusOf(error);
      toast.error(wasRefused(status) ? getErrorMessage(error, t('apply.failed')) : t('apply.unconfirmed'));
      if (status === 409 || !wasRefused(status)) onStale();
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={isApplying ? undefined : onClose}
      maxWidth="2xl"
      padding="md"
      title={t('apply.title')}
      description={t('apply.description')}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={isApplying}>
            {tc('cancel')}
          </Button>
          <Button type="button" onClick={apply} isLoading={isApplying} disabled={chosen.length === 0}>
            {t('apply.submit', { count: chosen.length })}
          </Button>
        </>
      }
    >
      <ul aria-label={t('list.label')} className={TABLE_BODY_CLASS}>
        {rows.map(({ change, outcome, schedule, apply: state }) => {
          const { name, when, what } = describe(change);
          const words = (
            <>
              <span className="block font-medium text-gray-900 dark:text-gray-100 break-words">{name}</span>
              <span className="block text-gray-600 dark:text-gray-300">{when}</span>
              {what.map((part) => (
                <span key={part} className="block text-gray-900 dark:text-gray-100">
                  {part}
                </span>
              ))}
            </>
          );
          return (
            <li key={change.id} className="py-3 text-sm">
              {state.state === 'ready' ? (
                <>
                  <label className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={!unticked.has(change.id)}
                      onChange={(e) => toggle(change.id, e.target.checked)}
                      disabled={isApplying}
                      className="mt-0.5 h-4 w-4 rounded border-gray-300 text-blue-600 focus-visible:ring-blue-500 dark:border-gray-600"
                    />
                    <span className="min-w-0 flex-1">{words}</span>
                  </label>
                  {sideEffects(change, outcome, schedule).map((note) => (
                    <p key={note} className="mt-1 pl-7 text-amber-700 dark:text-amber-300">
                      {note}
                    </p>
                  ))}
                </>
              ) : (
                <div className="flex flex-wrap items-start gap-3 pl-7">
                  <div className="min-w-0 flex-1">
                    {words}
                    <p className="mt-1 text-amber-700 dark:text-amber-300">
                      {state.state === 'editor'
                        ? t(`apply.needs.${state.editor}`)
                        : state.state === 'notYet'
                          ? t(`apply.notYet.${state.reason}`)
                          : noticeText({ kind: 'gone', reason: outcome?.gone ?? 'deleted' })}
                    </p>
                  </div>
                  {state.state === 'editor' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="w-full sm:w-auto"
                      disabled={isApplying}
                      onClick={() => onOpenEditor(change, state)}
                    >
                      {t(`apply.open.${state.editor}`)}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
