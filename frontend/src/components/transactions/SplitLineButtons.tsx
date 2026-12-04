'use client';

import { TrashIcon } from '@heroicons/react/24/outline';
import { HOVER_TOOLBAR_BUTTON } from '@/components/ui/Card';

/**
 * The trash button at the end of a split line. The transaction form's
 * `SplitEditor` and the rule editor's split action both draw it, so a line is
 * removed the same way on both screens.
 */

const REMOVE_CLASS =
  'text-red-600 dark:text-red-400 hover:text-red-800 dark:hover:text-red-300 disabled:opacity-50 disabled:cursor-not-allowed';

interface RemoveSplitLineButtonProps {
  onClick: () => void;
  disabled?: boolean;
  /** The accessible name (`aria-label`), repeated as the hover tooltip. */
  title: string;
  /** An accessible name that differs from the tooltip, e.g. one naming the line. */
  ariaLabel?: string;
}

export function RemoveSplitLineButton({ onClick, disabled, title, ariaLabel }: RemoveSplitLineButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={REMOVE_CLASS}
      aria-label={ariaLabel ?? title}
      title={title}
    >
      <TrashIcon className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

const PLUS_PATH = 'M12 6v6m0 0v6m0-6h6m-6 0H6';

const ADD_REMAINING_CLASS =
  'text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 disabled:opacity-50 disabled:cursor-not-allowed';

interface AddRemainingToLineButtonProps {
  onClick: () => void;
  disabled?: boolean;
  /** The accessible name (`aria-label`), repeated as the hover tooltip. */
  title: string;
}

/**
 * The plus button beside a line's trash button that puts the unassigned
 * remainder on that line. The split editor and the investment form's fees and
 * taxes editor both draw it.
 */
export function AddRemainingToLineButton({ onClick, disabled, title }: AddRemainingToLineButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={ADD_REMAINING_CLASS}
      aria-label={title}
      title={title}
    >
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={PLUS_PATH} />
      </svg>
    </button>
  );
}

// The row sits in the grey footer bar under the lines, so its hover is the
// toolbar button's, which lifts a step against that bar in both modes.
const ADD_LINE_CLASS = `w-full px-3 py-2 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200 ${HOVER_TOOLBAR_BUTTON} disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-1`;

interface AddLineFooterButtonProps {
  onClick: () => void;
  disabled?: boolean;
  label: string;
}

/**
 * The full-width "+ Add ..." row under a list of lines, on the desktop table's
 * footer and under the phone cards alike.
 */
export function AddLineFooterButton({ onClick, disabled, label }: AddLineFooterButtonProps) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={ADD_LINE_CLASS}>
      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={PLUS_PATH} />
      </svg>
      <span>{label}</span>
    </button>
  );
}
