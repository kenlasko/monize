'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import toast from 'react-hot-toast';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import { loadFutureTransactions } from '@/lib/future-transactions';
import { projectPayrollOccurrence, type FutureTransaction } from '@/lib/forecast';
import { getErrorMessage } from '@/lib/errors';
import { createLogger } from '@/lib/logger';
import {
  runScheduledAction,
  scheduledConfirmConfig,
} from '@/components/scheduled-transactions/ScheduledTransactionListParts';
import type { ScheduledRegisterRow } from '@/lib/scheduled-register-rows';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
import type {
  ScheduledTransaction,
  ScheduledTransactionOverride,
} from '@/types/scheduled-transaction';

const ScheduledTransactionForm = dynamic(
  () =>
    import('@/components/scheduled-transactions/ScheduledTransactionForm').then(
      (m) => m.ScheduledTransactionForm,
    ),
  { ssr: false },
);
const OverrideEditorDialog = dynamic(
  () =>
    import('@/components/scheduled-transactions/OverrideEditorDialog').then(
      (m) => m.OverrideEditorDialog,
    ),
  { ssr: false },
);
const PostTransactionDialog = dynamic(
  () =>
    import('@/components/scheduled-transactions/PostTransactionDialog').then(
      (m) => m.PostTransactionDialog,
    ),
  { ssr: false },
);

const logger = createLogger('ScheduledOccurrenceActions');

/**
 * What happens to a scheduled occurrence the Transactions register lists as a
 * projected row (issue #3131).
 *
 * The register asks first whether the change is to this one occurrence (the
 * same override Bills & Deposits writes when one instance is edited) or to the
 * whole schedule (the schedule form, with Bills & Deposits' own question about
 * the occurrences already changed). The schedule's next occurrence can also be
 * posted or skipped from here: those two act on the next one only, so a later
 * row does not offer them.
 *
 * Every dialog is the one Bills & Deposits opens, so a change made here is the
 * change made there.
 */
type Step =
  | { kind: 'choose' }
  | { kind: 'occurrence'; existingOverride: ScheduledTransactionOverride | null }
  | { kind: 'overridesConfirm'; count: number }
  | { kind: 'schedule'; overridesDeleted?: boolean }
  | { kind: 'post'; futureTransactions: FutureTransaction[] }
  | { kind: 'skip' };

interface ScheduledOccurrenceActionsProps {
  /** The row whose choices are open; `null` while none is. */
  row: ScheduledRegisterRow | null;
  accounts: Account[];
  categories: Category[];
  scheduledTransactions: ScheduledTransaction[];
  /**
   * The schedule list failed to load, so a row without its schedule is
   * unknown, not someone else's: the dialog says so and offers a retry.
   */
  schedulesUnavailable: boolean;
  /** Reads the schedule list again; resolves once it has answered. */
  onRetrySchedules: () => Promise<void>;
  onClose: () => void;
  /** A change was saved: the page reloads the schedules, the register and the chart. */
  onChanged: () => void;
}

/**
 * Whether the occurrence is the schedule's next one, the only one Post and Skip
 * act on: both pin the schedule's next due slot, so offering them on a later
 * row would post or skip a different occurrence than the one clicked.
 */
export function isNextOccurrence(row: ScheduledRegisterRow): boolean {
  const schedule = row.schedule;
  if (!schedule?.nextDueDate) return false;
  // Slot against slot: `nextDueDate` is the next occurrence's recurrence slot
  // (an override that moves it carries the moved date separately, which is
  // what `nextOccurrenceDueDate` reads), and `originalDate` is the row's.
  // Neither is shown or priced here, so the occurrence helpers do not apply.
  return schedule.nextDueDate.split('T')[0] === row.occurrence.originalDate;
}

export function ScheduledOccurrenceActions(props: ScheduledOccurrenceActionsProps) {
  // Each opened row starts at its own first step.
  return props.row ? <OccurrenceActions key={props.row.id} {...props} row={props.row} /> : null;
}

function OccurrenceActions({
  row,
  accounts,
  categories,
  scheduledTransactions,
  schedulesUnavailable,
  onRetrySchedules,
  onClose,
  onChanged,
}: ScheduledOccurrenceActionsProps & { row: ScheduledRegisterRow }) {
  const t = useTranslations('transactions');
  const tb = useTranslations('bills');
  const tsched = useTranslations('scheduledTransactions');
  const tc = useTranslations('common');
  const { formatDate } = useDateFormat();
  const financialToday = useFinancialToday();
  const [step, setStep] = useState<Step>({ kind: 'choose' });
  const [busy, setBusy] = useState(false);
  const schedule = row.schedule;
  const { occurrence } = row;
  const date = formatDate(occurrence.occurrenceDate);
  const next = isNextOccurrence(row);

  const finish = () => {
    onChanged();
    onClose();
  };

  const openOccurrence = async () => {
    if (!schedule) return;
    setBusy(true);
    let existingOverride: ScheduledTransactionOverride | null = null;
    try {
      existingOverride = await scheduledTransactionsApi.getOverrideByDate(
        schedule.id,
        occurrence.originalDate,
      );
    } catch (error) {
      // As on Bills & Deposits: the editor opens on the template's figures.
      logger.error('Failed to load the occurrence override:', error);
    }
    setBusy(false);
    setStep({ kind: 'occurrence', existingOverride });
  };

  const openSchedule = async () => {
    if (!schedule) return;
    setBusy(true);
    try {
      const { hasOverrides, count } = await scheduledTransactionsApi.hasOverrides(schedule.id);
      setStep(hasOverrides ? { kind: 'overridesConfirm', count } : { kind: 'schedule' });
    } catch (error) {
      // As on Bills & Deposits: a failed check still lets the schedule be edited.
      logger.error('Failed to check overrides:', error);
      setStep({ kind: 'schedule' });
    } finally {
      setBusy(false);
    }
  };

  const deleteOverridesThenEdit = async () => {
    if (!schedule) return;
    try {
      await scheduledTransactionsApi.deleteAllOverrides(schedule.id);
      toast.success(tb('toasts.overridesDeleted'));
      setStep({ kind: 'schedule', overridesDeleted: true });
    } catch (error) {
      toast.error(getErrorMessage(error, tb('toasts.overridesDeleteFailed')));
      logger.error(error);
      onClose();
    }
  };

  const retrySchedules = async () => {
    setBusy(true);
    try {
      await onRetrySchedules();
    } finally {
      setBusy(false);
    }
  };

  const openPost = async () => {
    setBusy(true);
    try {
      // The dialog's balance preview layers the posted future rows onto the
      // current balance, exactly as on Bills & Deposits.
      const futureTransactions = await loadFutureTransactions(tb('forecast.untitledTransaction'));
      setStep({ kind: 'post', futureTransactions });
    } catch (error) {
      toast.error(getErrorMessage(error, t('scheduledActions.loadFailed')));
      logger.error(error);
    } finally {
      setBusy(false);
    }
  };

  const skip = async () => {
    if (!schedule) return;
    setBusy(true);
    const changed = await runScheduledAction('skip', schedule, tsched);
    setBusy(false);
    if (changed) finish();
    else onClose();
  };

  if (step.kind === 'occurrence' && schedule) {
    return (
      <OverrideEditorDialog
        isOpen
        scheduledTransaction={schedule}
        overrideDate={occurrence.originalDate}
        categories={categories}
        accounts={accounts}
        existingOverride={step.existingOverride}
        payrollDeductions={projectPayrollOccurrence(
          scheduledTransactions,
          schedule.id,
          occurrence.originalDate,
          financialToday,
        )}
        onClose={onClose}
        onSave={onChanged}
      />
    );
  }

  if (step.kind === 'overridesConfirm') {
    // Bills & Deposits' own question, in its own words: three answers, so a
    // titled Modal rather than a two-button ConfirmDialog.
    return (
      <Modal isOpen onClose={onClose} maxWidth="lg" className="p-6" title={tb('overrideConfirm.title')}>
        <div className="mb-4">
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {tb('overrideConfirm.message', { count: step.count })}
          </p>
          <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
            {tb('overrideConfirm.question')}
          </p>
        </div>
        <div className="flex flex-col space-y-3 sm:flex-row sm:space-y-0 sm:space-x-3 sm:justify-end">
          <Button variant="outline" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button variant="outline" onClick={() => setStep({ kind: 'schedule' })}>
            {tb('overrideConfirm.keepButton')}
          </Button>
          <Button variant="danger" onClick={deleteOverridesThenEdit}>
            {tb('overrideConfirm.deleteButton')}
          </Button>
        </div>
      </Modal>
    );
  }

  if (step.kind === 'schedule' && schedule) {
    // The overrides are gone whether or not the form is saved: closing it
    // still reloads the register, whose rows and balances counted them.
    const closeSchedule = step.overridesDeleted ? finish : onClose;
    return (
      <Modal
        isOpen
        onClose={closeSchedule}
        maxWidth="6xl"
        className="p-6 !max-w-[69rem]"
        pushHistory
        title={tb('form.titleEdit')}
      >
        <ScheduledTransactionForm
          key={schedule.id}
          scheduledTransaction={schedule}
          onSuccess={finish}
          onCancel={closeSchedule}
        />
      </Modal>
    );
  }

  if (step.kind === 'post' && schedule) {
    return (
      <PostTransactionDialog
        isOpen
        scheduledTransaction={schedule}
        categories={categories}
        accounts={accounts}
        scheduledTransactions={scheduledTransactions}
        futureTransactions={step.futureTransactions}
        onClose={onClose}
        onPosted={onChanged}
      />
    );
  }

  if (step.kind === 'skip' && schedule) {
    return (
      <ConfirmDialog
        isOpen
        {...scheduledConfirmConfig('skip', schedule, tsched)}
        onConfirm={skip}
        onCancel={onClose}
      />
    );
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      maxWidth="md"
      className="p-6"
      title={t('scheduledActions.title', { name: occurrence.name })}
    >
      <p className="text-sm text-gray-600 dark:text-gray-300">
        {occurrence.overdue
          ? t('scheduledActions.overdueIntro', { date })
          : t('scheduledActions.intro', { date })}
      </p>
      {schedule ? (
        <div className="mt-4 flex flex-col gap-2">
          <Button variant="outline" onClick={openOccurrence} disabled={busy} className="justify-start text-left">
            <span className="flex flex-col items-start">
              <span>{t('scheduledActions.occurrence')}</span>
              <span className="text-xs font-normal text-gray-500 dark:text-gray-400">
                {t('scheduledActions.occurrenceHint', { date })}
              </span>
            </span>
          </Button>
          <Button variant="outline" onClick={openSchedule} disabled={busy} className="justify-start text-left">
            <span className="flex flex-col items-start">
              <span>{t('scheduledActions.schedule')}</span>
              <span className="text-xs font-normal text-gray-500 dark:text-gray-400">
                {t('scheduledActions.scheduleHint')}
              </span>
            </span>
          </Button>
          {next && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button onClick={openPost} disabled={busy}>
                {t('scheduledActions.post')}
              </Button>
              <Button variant="outline" onClick={() => setStep({ kind: 'skip' })} disabled={busy}>
                {t('scheduledActions.skip')}
              </Button>
            </div>
          )}
        </div>
      ) : schedulesUnavailable ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-gray-600 dark:text-gray-300">{t('scheduledActions.loadFailed')}</p>
          <Button variant="outline" onClick={retrySchedules} disabled={busy}>
            {tc('errorPage.tryAgain')}
          </Button>
        </div>
      ) : (
        <p className="mt-4 text-sm text-gray-600 dark:text-gray-300">{t('scheduledActions.notOwn')}</p>
      )}
      <div className="mt-6 flex justify-end">
        <Button variant="ghost" onClick={onClose}>
          {tc('cancel')}
        </Button>
      </div>
    </Modal>
  );
}
