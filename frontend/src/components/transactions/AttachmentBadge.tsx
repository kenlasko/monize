'use client';

import { useTranslations } from 'next-intl';
import { PaperClipIcon } from '@heroicons/react/24/outline';
import { STOP_ROW_PRESS } from '@/components/transactions/RegisterRowActions';
import { REGISTER_ATTACHMENTS_FALLBACK } from '@/components/transactions/register-columns';
import { cn } from '@/lib/utils';

/**
 * The paperclip a row with attachments shows. One rendering for the tier
 * table's Attachments column, the phone card, the Money row and the Pebble
 * row, so they cannot drift; the caller decides whether a row has anything to
 * show (the tier cell prints a dash for none, the card prints nothing at all).
 *
 * With `onOpen` it is a button that opens the files without opening the
 * transaction; without it, a plain mark. `onInk` is a Pebble row's inked
 * (inspected) fill, where the muted grey would vanish, so the badge takes the
 * row's own colour instead.
 *
 * `besidePayee` is the tier row's stand-in for the Attachments column on a
 * register too narrow to draw it: gone again at the width the column returns,
 * in the colour theme's accent (the blue ramp every palette redefines), and
 * with a count only when there is more than one file. On a phone, whose payee
 * column is capped at 100px, it is the icon alone and sits closer to the name.
 */
export function AttachmentBadge({
  count,
  onInk = false,
  besidePayee = false,
  onOpen,
}: {
  count: number;
  onInk?: boolean;
  besidePayee?: boolean;
  onOpen?: () => void;
}) {
  const t = useTranslations('transactions');
  const label = t('list.attachmentsCount', { count });
  const testId = besidePayee ? 'attachment-badge-inline' : 'attachment-badge';
  const className = cn(
    'inline-flex shrink-0 items-center gap-1',
    onInk
      ? 'opacity-80'
      : besidePayee
        ? 'text-sm font-medium text-blue-600 dark:text-blue-400'
        : 'text-gray-600 dark:text-gray-300',
    besidePayee && `max-sm:-ml-1 ${REGISTER_ATTACHMENTS_FALLBACK}`,
  );
  const content = (
    <>
      <PaperClipIcon className={besidePayee ? 'w-4 h-4' : 'w-3.5 h-3.5'} aria-hidden="true" />
      {!besidePayee && count}
      {besidePayee && count > 1 && <span className="max-sm:hidden">{count}</span>}
    </>
  );

  if (!onOpen) {
    return (
      <span data-testid={testId} className={className} role="img" aria-label={label}>
        {content}
      </span>
    );
  }
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      aria-haspopup="dialog"
      title={label}
      // The padding widens the target and the margin gives it back, so the
      // button takes the same room on the row as the plain mark.
      className={cn(
        className,
        '-m-1 rounded p-1',
        besidePayee && 'max-sm:-ml-2',
        'transition-colors motion-reduce:transition-none focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
        onInk
          ? 'hover:opacity-100'
          : 'hover:text-blue-800 dark:hover:text-blue-300',
      )}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      {...STOP_ROW_PRESS}
    >
      {content}
    </button>
  );
}
