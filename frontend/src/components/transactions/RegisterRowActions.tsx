'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { CalendarIcon, DocumentDuplicateIcon } from '@heroicons/react/24/outline';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { ActionIcon, TONE_TEXT_CLASS } from '@/components/ui/row-actions';
import { useClickOutside } from '@/hooks/useClickOutside';
import type { DensityLevel } from '@/hooks/useTableDensity';
import { isProvisionalAmount } from '@/lib/provisional-amount';
import type { Transaction } from '@/types/transaction';

/**
 * The register's row actions are icons at every density, named by their
 * `aria-label` and explained by their `title`: words in the sticky Actions
 * column made it the widest column on the row, and an over-wide row scrolls
 * Amount out from behind it. The icons are the shared row-action set, so a
 * verb looks the same here as in every other list.
 */
const REGISTER_ACTION_BUTTON =
  'ui-register-action inline-flex items-center justify-center p-1 rounded align-middle hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed';

function registerActionIconClass(density: DensityLevel): string {
  return density === 'dense' ? 'w-3.5 h-3.5' : 'w-4 h-4';
}

/** Keep a control drawn over a row from opening the row's editor or action sheet. */
export const STOP_ROW_PRESS = {
  onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
  onTouchStart: (e: React.TouchEvent) => e.stopPropagation(),
  onContextMenu: (e: React.MouseEvent) => e.stopPropagation(),
};

function CopyDropdown({ density, onDuplicate, onScheduleRecurring, onShareExpense }: {
  density: DensityLevel;
  onDuplicate?: () => void;
  onScheduleRecurring?: () => void;
  onShareExpense?: () => void;
}) {
  const t = useTranslations('transactions');
  const ts = useTranslations('sharedExpenses');
  const [isOpen, setIsOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [dropdownPos, setDropdownPos] = useState({ top: 0, left: 0 });

  const updatePosition = useCallback(() => {
    if (buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      setDropdownPos({ top: rect.bottom + 4, left: rect.right });
    }
  }, []);

  useClickOutside([dropdownRef, buttonRef], () => setIsOpen(false), { enabled: isOpen });

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const handleScroll = () => setIsOpen(false);
    window.addEventListener('scroll', handleScroll, true);
    return () => window.removeEventListener('scroll', handleScroll, true);
  }, [isOpen, updatePosition]);

  // If only one action is available, render a simple button
  if (onDuplicate && !onScheduleRecurring && !onShareExpense) {
    return (
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onDuplicate(); }}
        className={`${REGISTER_ACTION_BUTTON} ${TONE_TEXT_CLASS.neutral}`}
        title={t('row.copyOptions.duplicateTitle')}
        aria-label={t('row.copyOptions.copy')}
      >
        <ActionIcon name="duplicate" className={registerActionIconClass(density)} />
      </button>
    );
  }

  return (
    <div className="relative inline-block">
      <button
        ref={buttonRef}
        type="button"
        onClick={(e) => { e.stopPropagation(); setIsOpen(prev => !prev); }}
        className={`${REGISTER_ACTION_BUTTON} ${TONE_TEXT_CLASS.neutral}`}
        title={t('row.copyOptions.title')}
        aria-label={t('row.copyOptions.copy')}
        aria-haspopup="menu"
        aria-expanded={isOpen}
      >
        <ActionIcon name="duplicate" className={registerActionIconClass(density)} />
      </button>
      {isOpen && createPortal(
        <div ref={dropdownRef} className="fixed z-50 w-56 rounded-md shadow-lg bg-white dark:bg-gray-800 ring-1 ring-black/5 dark:ring-white/10 py-1" style={{ top: dropdownPos.top, left: dropdownPos.left, transform: 'translateX(-100%)' }}>
          {onDuplicate && (
            <button
              onClick={(e) => { e.stopPropagation(); setIsOpen(false); onDuplicate(); }}
              className={`w-full px-3 py-2 text-left text-sm text-gray-700 dark:text-gray-200 ${HOVER_ROW_ON_CARD} flex items-center gap-2`}
            >
              <DocumentDuplicateIcon className="w-4 h-4 text-gray-400" aria-hidden="true" />
              {t('row.copyOptions.duplicate')}
            </button>
          )}
          {onScheduleRecurring && (
            <button
              onClick={(e) => { e.stopPropagation(); setIsOpen(false); onScheduleRecurring(); }}
              className={`w-full px-3 py-2 text-left text-sm text-gray-700 dark:text-gray-200 ${HOVER_ROW_ON_CARD} flex items-center gap-2 whitespace-nowrap`}
            >
              <CalendarIcon className="w-4 h-4 shrink-0 text-gray-400" aria-hidden="true" />
              {t('row.copyOptions.scheduleRecurring')}
            </button>
          )}
          {onShareExpense && (
            <button
              onClick={(event) => { event.stopPropagation(); setIsOpen(false); onShareExpense(); }}
              {...STOP_ROW_PRESS}
              className={`w-full px-3 py-2 text-left text-sm text-gray-700 dark:text-gray-200 ${HOVER_ROW_ON_CARD} whitespace-nowrap`}
            >
              {ts('splitWithPeople')}
            </button>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}

export interface RegisterRowActionsProps {
  transaction: Transaction;
  density: DensityLevel;
  /** A projected occurrence: its one action opens its choices through `onRowClick`. */
  scheduled: boolean;
  isDeleting: boolean;
  hideDelete?: boolean;
  onRowClick: (transaction: Transaction) => void;
  onEdit?: (transaction: Transaction) => void;
  onDuplicate?: (transaction: Transaction) => void;
  onScheduleRecurring?: (transaction: Transaction) => void;
  onShareExpense?: (transaction: Transaction) => void;
  onConfirmAmount?: (transaction: Transaction) => void;
  onDeleteClick: (transaction: Transaction) => void;
}

/**
 * The contents of a register row's sticky Actions cell, shared by the
 * standard row and the Money row. The caller owns the `<td>` (its padding,
 * its sticky background); this renders only the buttons.
 */
export function RegisterRowActions({
  transaction,
  density,
  scheduled,
  isDeleting,
  hideDelete,
  onRowClick,
  onEdit,
  onDuplicate,
  onScheduleRecurring,
  onShareExpense,
  onConfirmAmount,
  onDeleteClick,
}: RegisterRowActionsProps) {
  const t = useTranslations('transactions');
  const tc = useTranslations('common');
  return (
    <>
      {scheduled ? (
        // One action: the occurrence's choices (this one, the schedule,
        // post, skip), opened through the list exactly as a row click is.
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onRowClick(transaction); }}
          className={`${REGISTER_ACTION_BUTTON} not-italic ${TONE_TEXT_CLASS.primary}`}
          title={t('list.scheduled.optionsTitle')}
          aria-label={tc('edit')}
        >
          <ActionIcon name="edit" className={registerActionIconClass(density)} />
        </button>
      ) : (
      <>
      {onEdit && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onEdit(transaction); }}
          className={`${REGISTER_ACTION_BUTTON} ${transaction.linkedInvestmentTransactionId ? TONE_TEXT_CLASS.success : TONE_TEXT_CLASS.primary}`}
          title={transaction.linkedInvestmentTransactionId ? t('list.row.linkedInvestmentTitle') : tc('edit')}
          aria-label={transaction.linkedInvestmentTransactionId ? t('list.row.viewButton') : tc('edit')}
        >
          <ActionIcon
            name={transaction.linkedInvestmentTransactionId ? 'view' : 'edit'}
            className={registerActionIconClass(density)}
          />
        </button>
      )}
      {onConfirmAmount && isProvisionalAmount(transaction) && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onConfirmAmount(transaction); }}
          className={`${REGISTER_ACTION_BUTTON} ${TONE_TEXT_CLASS.primary}`}
          title={t('provisional.confirmActionTitle')}
          aria-label={t('provisional.confirmAction')}
        >
          <ActionIcon name="reconcile" className={registerActionIconClass(density)} />
        </button>
      )}
      {!transaction.linkedInvestmentTransactionId && (onDuplicate || onScheduleRecurring || onShareExpense) && (
        <CopyDropdown
          density={density}
          onShareExpense={onShareExpense ? () => onShareExpense(transaction) : undefined}
          onDuplicate={onDuplicate ? () => onDuplicate(transaction) : undefined}
          onScheduleRecurring={onScheduleRecurring ? () => onScheduleRecurring(transaction) : undefined}
        />
      )}
      {!transaction.linkedInvestmentTransactionId && !hideDelete && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onDeleteClick(transaction); }}
          disabled={isDeleting}
          aria-busy={isDeleting || undefined}
          className={`${REGISTER_ACTION_BUTTON} ${TONE_TEXT_CLASS.delete}`}
          title={tc('delete')}
          aria-label={tc('delete')}
        >
          <ActionIcon name="delete" className={registerActionIconClass(density)} />
        </button>
      )}
      </>
      )}
    </>
  );
}
