'use client';

import { useTranslations } from 'next-intl';
import { PaperClipIcon } from '@heroicons/react/24/outline';

/**
 * The paperclip and count a row with attachments shows. One rendering for
 * the tier table's Attachments column, the phone card and the Pebble row, so
 * they cannot drift; the caller decides whether a row has anything to show
 * (the tier cell prints a dash for none, the card prints nothing at all).
 * `onInk` is a Pebble row's inked (inspected) fill, where the muted grey would
 * vanish, so the badge takes the row's own colour instead.
 */
export function AttachmentBadge({ count, onInk = false }: { count: number; onInk?: boolean }) {
  const t = useTranslations('transactions');
  return (
    <span
      data-testid="attachment-badge"
      className={`inline-flex items-center gap-1 ${onInk ? 'opacity-80' : 'text-gray-600 dark:text-gray-300'}`}
      role="img"
      aria-label={t('list.attachmentsCount', { count })}
    >
      <PaperClipIcon className="w-3.5 h-3.5" aria-hidden="true" />
      {count}
    </span>
  );
}
