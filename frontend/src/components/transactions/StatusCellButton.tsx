'use client';

import { useTranslations } from 'next-intl';
import { TransactionStatus } from '@/types/transaction';

interface StatusCellButtonProps {
  status: TransactionStatus;
  dense: boolean;
  onCycle: () => void;
  /**
   * The button sits on a Pebble row's inked (inspected) fill: near-black in
   * light mode, near-white in dark mode. The usual 600/400 label colours
   * vanish on that fill, so it takes the steps that read on it.
   */
  onInk?: boolean;
  /**
   * The row is in a closed account, whose rows keep the status they were
   * closed with: the server refuses the change (issue #2681), so the cell
   * shows the status and says why it cannot be cycled.
   */
  disabled?: boolean;
}

const INK_TONE = {
  reconciled: 'text-blue-300 dark:text-blue-700',
  cleared: 'text-green-300 dark:text-green-700',
  void: 'text-red-300 dark:text-red-700',
  pending: 'text-gray-400 dark:text-gray-500',
};
const PLAIN_TONE = {
  reconciled: 'text-blue-600 dark:text-blue-400',
  cleared: 'text-green-600 dark:text-green-400',
  void: 'text-red-600 dark:text-red-400',
  pending: 'text-gray-400 dark:text-gray-500',
};

/**
 * The one status cell: a click-to-cycle button showing the coloured status
 * label (single letters in dense mode). Used by the cash register's rows and
 * the investment register's rows -- do not hand-roll a second one; the
 * ui-conventions test fails on the dense-label keys appearing anywhere else.
 * Strings live in the `transactions` catalog whichever register mounts it.
 */
export function StatusCellButton({
  status,
  dense,
  onCycle,
  onInk = false,
  disabled = false,
}: StatusCellButtonProps) {
  const t = useTranslations('transactions');
  const tone = onInk ? INK_TONE : PLAIN_TONE;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onCycle();
      }}
      aria-disabled={disabled || undefined}
      className={`ui-register-status text-sm px-3 py-1.5 -my-1 rounded-md transition-colors ${
        disabled
          ? 'cursor-not-allowed'
          : onInk
            ? 'hover:bg-white/10 dark:hover:bg-gray-900/10'
            : 'hover:bg-gray-100 dark:hover:bg-gray-700'
      }`}
      title={disabled ? t('list.status.closedAccountTitle') : t('list.status.cycleTitle')}
    >
      {status === TransactionStatus.RECONCILED ? (
        <span className={tone.reconciled}>
          {dense ? t('list.status.reconciledDense') : t('list.status.reconciled')}
        </span>
      ) : status === TransactionStatus.CLEARED ? (
        <span className={tone.cleared}>
          {dense ? t('list.status.clearedDense') : t('list.status.cleared')}
        </span>
      ) : status === TransactionStatus.VOID ? (
        <span className={tone.void}>
          {dense ? t('list.status.voidDense') : t('list.status.void').toUpperCase()}
        </span>
      ) : (
        <span className={tone.pending}>
          {dense ? t('list.status.pendingDense') : t('list.status.pending')}
        </span>
      )}
    </button>
  );
}
