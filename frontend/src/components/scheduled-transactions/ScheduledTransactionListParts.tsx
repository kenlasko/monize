'use client';

import { addDays, isBefore, isSameDay, startOfDay } from 'date-fns';
import { rangeAnchor } from '@/lib/date-range';
import { useFinancialToday } from '@/hooks/useFinancialToday';
import { useTranslations } from 'next-intl';
import { useCallback, type JSX } from 'react';
import { AxiosError } from 'axios';
import toast from 'react-hot-toast';
import { ScheduledTransaction } from '@/types/scheduled-transaction';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';
import { occurrencePin } from '@/lib/scheduled-effective-amount';
import { lastPaidDate } from '@/lib/bills-sort';
import { getErrorMessage } from '@/lib/errors';
import { parseLocalDate } from '@/lib/utils';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { EllipsisVerticalIcon } from '@heroicons/react/24/outline';
import { EmptyState } from '@/components/ui/EmptyState';
import type { RowAction } from '@/components/ui/row-actions/rowAction';

/**
 * The pieces of the bills list that carry no `ui-conventions` fingerprint.
 *
 * `ScheduledTransactionList.tsx` is on the recorded row-hover, divide-string and
 * pill baselines, and those baselines are keyed PER FILE -- so everything that
 * spells one of them (the row `<tr>`, the category / auto-post / due-status /
 * "modified" chips) stays in that file, and only these fingerprint-free pieces
 * live here. That is also why this file exists at all: the phone card branch
 * would otherwise take the list past the repo's 800-line ceiling.
 */

/** The three row actions that go through the confirmation dialog. */
export type ConfirmAction = 'post' | 'skip' | 'delete';

/** Which schedule the confirmation dialog is open over, and for which action. */
export interface ConfirmState {
  isOpen: boolean;
  action: ConfirmAction | null;
  transaction: ScheduledTransaction | null;
}

export interface ScheduledActionLabels {
  post: string;
  skip: string;
  editOccurrence: string;
  editSchedule: string;
  delete: string;
}

export interface ScheduledActionHandlers {
  onPost?: (transaction: ScheduledTransaction) => void;
  onOpenConfirm: (action: 'post' | 'skip' | 'delete', transaction: ScheduledTransaction) => void;
  onEdit?: (transaction: ScheduledTransaction) => void;
  onEditOccurrence?: (transaction: ScheduledTransaction) => void;
}

/**
 * Builds the standard row actions for a scheduled transaction. Shared by the
 * desktop `RowActions` cell and the mobile `RowActionSheet` -- which is also
 * what makes the phone card's dropped Actions column safe: the sheet a long
 * press, a right-click or `RowActionsButton` opens offers exactly these.
 */
export function buildScheduledActions(
  transaction: ScheduledTransaction,
  isProcessing: boolean,
  labels: ScheduledActionLabels,
  handlers: ScheduledActionHandlers,
): RowAction[] {
  return [
    {
      key: 'post',
      label: labels.post,
      icon: 'post',
      tone: 'success',
      disabled: isProcessing,
      onClick: () => (handlers.onPost ? handlers.onPost(transaction) : handlers.onOpenConfirm('post', transaction)),
      hidden: !transaction.isActive,
    },
    {
      key: 'skip',
      label: labels.skip,
      icon: 'skip',
      tone: 'warning',
      disabled: isProcessing,
      onClick: () => handlers.onOpenConfirm('skip', transaction),
      hidden: !transaction.isActive || transaction.frequency === 'ONCE',
    },
    {
      key: 'editOccurrence',
      label: labels.editOccurrence,
      icon: 'schedule',
      tone: 'accent',
      onClick: () => handlers.onEditOccurrence?.(transaction),
      hidden: !handlers.onEditOccurrence || !transaction.isActive,
    },
    {
      key: 'editSchedule',
      label: labels.editSchedule,
      icon: 'edit',
      tone: 'primary',
      onClick: () => handlers.onEdit?.(transaction),
      hidden: !handlers.onEdit,
    },
    {
      key: 'delete',
      label: labels.delete,
      icon: 'delete',
      tone: 'delete',
      destructive: true,
      disabled: isProcessing,
      onClick: () => handlers.onOpenConfirm('delete', transaction),
    },
  ];
}

/** Label plus chip colour for how close an occurrence is to its due date. */
export interface DueDateStatus {
  label: string;
  className: string;
}

export type DueState = 'overdue' | 'dueToday' | 'dueSoon';

const DUE_STATE_CLASS: Record<DueState, string> = {
  overdue: 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200',
  dueToday: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200',
  dueSoon: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200',
};

/**
 * Whether an occurrence is overdue, due today or due soon (within the week) --
 * one decision, read by the row, the phone card, the due list at the top of the
 * page and Pebble's "next up" block. It answers `null` for a date far enough
 * out that nothing is said about it, which is a known state rather than an
 * unknown one, and for a schedule with no date.
 *
 * @param todayYmd `YYYY-MM-DD`, the user's financial today.
 */
export function dueStateOf(dueDate: string | undefined | null, todayYmd: string): DueState | null {
  if (!dueDate) return null;
  const date = parseLocalDate(dueDate);
  if (!date || isNaN(date.getTime())) return null;
  const today = startOfDay(rangeAnchor({ today: todayYmd }));
  if (isBefore(date, today)) return 'overdue';
  if (isSameDay(date, today)) return 'dueToday';
  return isBefore(date, addDays(today, 7)) ? 'dueSoon' : null;
}

/**
 * `dueStateOf` for today, with its translated label and chip colour. The row
 * compares the returned label against `list.dueDateStatus.overdue` to decide
 * the overdue row tint.
 */
export function useDueDateStatus(): (nextDueDate: string | undefined | null) => DueDateStatus | null {
  const t = useTranslations('scheduledTransactions');
  const financialToday = useFinancialToday();
  return useCallback(
    (nextDueDate: string | undefined | null) => {
      const state = dueStateOf(nextDueDate, financialToday);
      return state && { label: t(`list.dueDateStatus.${state}`), className: DUE_STATE_CLASS[state] };
    },
    [t, financialToday],
  );
}

/**
 * The Amount column's sign, colour and formatting -- one closure, handed to
 * BOTH of the row's layouts so a layout mode never re-decides a colour.
 *
 * `null` (and a value that is not a number) renders the muted placeholder
 * rather than a zero: an occurrence the server could not price is unknown, not
 * free. That placeholder is the tier table's own and is deliberately unchanged
 * here -- see the list's follow-ups for why it is not yet `UnknownAmount`.
 */
export function useScheduledAmountFormatter(): (
  amount: number | null | undefined,
  currencyCode?: string,
) => JSX.Element {
  const { formatCurrency } = useNumberFormat();
  return useCallback(
    (amount: number | null | undefined, currencyCode?: string) => {
      if (amount == null) return <span className="text-gray-400">—</span>;
      const numAmount = Number(amount);
      if (isNaN(numAmount)) return <span className="text-gray-400">—</span>;

      const isNegative = numAmount < 0;
      const absAmount = Math.abs(numAmount);
      const formatted = formatCurrency(absAmount, currencyCode);

      return (
        <span className={isNegative ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'}>
          {isNegative ? '-' : '+'}
          {formatted}
        </span>
      );
    },
    [formatCurrency],
  );
}

/**
 * The phone row's visible way to its action sheet, the one a long press opens:
 * without it nothing on the screen says a bill can be posted, skipped or edited
 * from here. It stops its own click, or the row would open the schedule too.
 */
export function RowActionsButton({
  transaction,
  onOpen,
}: {
  transaction: ScheduledTransaction;
  onOpen: (transaction: ScheduledTransaction) => void;
}) {
  const t = useTranslations('scheduledTransactions');
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen(transaction);
      }}
      aria-haspopup="dialog"
      aria-label={t('list.actionsFor', { name: transaction.name })}
      className="-my-2 -mr-2 inline-flex h-11 w-11 items-center justify-center rounded-md text-gray-600 hover:bg-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-300 dark:hover:bg-gray-700"
    >
      <EllipsisVerticalIcon className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

/**
 * Runs one confirmed row action against the API and reports the outcome.
 *
 * The caller keeps the in-flight bookkeeping (which row is busy, closing the
 * dialog, refreshing the list); this owns only the call and its two toasts, so
 * both are written once whichever layout the row was tapped in. It answers
 * whether the write SUCCEEDED, because a failed action must not trigger the
 * caller's refresh -- a refetch is a claim that something changed.
 *
 * Post and skip name the occurrence the row showed (`occurrencePin(row)`), so a
 * stale list cannot act on the next one. The one exception to "a failure
 * refreshes nothing" is the server's 409 on that pin: the error toast still
 * carries the server's message, but the row the user acted on is stale (the cron
 * or another tab already moved the schedule on), so this answers true and the
 * caller refetches the list.
 */
export async function runScheduledAction(
  action: 'post' | 'skip' | 'delete',
  transaction: ScheduledTransaction,
  t: (key: string) => string,
): Promise<boolean> {
  try {
    switch (action) {
      case 'post':
        await scheduledTransactionsApi.post(transaction.id, occurrencePin(transaction));
        toast.success(t('list.toasts.posted'));
        break;
      case 'skip':
        await scheduledTransactionsApi.skip(transaction.id, occurrencePin(transaction));
        toast.success(t('list.toasts.skipped'));
        break;
      case 'delete':
        await scheduledTransactionsApi.delete(transaction.id);
        toast.success(t('list.toasts.deleted'));
        break;
    }
    return true;
  } catch (error) {
    const messages = {
      post: t('list.toasts.postFailed'),
      skip: t('list.toasts.skipFailed'),
      delete: t('list.toasts.deleteFailed'),
    };
    toast.error(getErrorMessage(error, messages[action]));
    return error instanceof AxiosError && error.response?.status === 409 && action !== 'delete';
  }
}

/** Copy and severity for the post / skip / delete confirmation. */
export function scheduledConfirmConfig(
  action: 'post' | 'skip' | 'delete' | null,
  transaction: ScheduledTransaction | null,
  t: (key: string, values?: Record<string, string | number>) => string,
) {
  if (!action || !transaction) {
    return { title: '', message: '', confirmLabel: '', variant: 'info' as const };
  }

  switch (action) {
    case 'post':
      return {
        title: t('list.confirmPost.title'),
        message: t('list.confirmPost.message', { name: transaction.name, account: transaction.account?.name || 'account' }),
        confirmLabel: t('list.confirmPost.confirmLabel'),
        variant: 'info' as const,
      };
    case 'skip':
      return {
        title: t('list.confirmSkip.title'),
        message: t('list.confirmSkip.message', { name: transaction.name }),
        confirmLabel: t('list.confirmSkip.confirmLabel'),
        variant: 'warning' as const,
      };
    case 'delete':
      return {
        title: t('list.confirmDelete.title'),
        message: t('list.confirmDelete.message', { name: transaction.name }),
        confirmLabel: t('list.confirmDelete.confirmLabel'),
        variant: 'danger' as const,
      };
  }
}

/**
 * What the bills list shows with nothing to list. It replaces the table
 * outright, which is why neither layout has a `colSpan` empty-state row to
 * reconcile with the wrapped layout's single column.
 */
export function ScheduledEmptyState() {
  const t = useTranslations('scheduledTransactions');
  return (
    <EmptyState
      className="bg-gray-50 dark:bg-gray-800 rounded-lg"
      icon={
        <svg fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
        </svg>
      }
      title={t('list.empty.title')}
      description={t('list.empty.subtitle')}
      help="bills"
    />
  );
}

/**
 * What the Last Paid column shows, in BOTH layouts: the day the schedule last
 * posted (`lastPaidDate`), or the muted em dash the other columns draw for
 * "none" when it never has.
 */
export function ScheduledLastPaid({
  transaction,
  formatDate,
}: {
  transaction: ScheduledTransaction;
  formatDate: (date: string) => string;
}) {
  const date = lastPaidDate(transaction);
  return date ? (
    <>{formatDate(date)}</>
  ) : (
    <span className="text-xs text-gray-400 dark:text-gray-500">{'\u2014'}</span>
  );
}
