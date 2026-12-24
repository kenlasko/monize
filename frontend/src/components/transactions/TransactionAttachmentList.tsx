'use client';

import { useTranslations } from 'next-intl';
import { DocumentIcon, PaperClipIcon } from '@heroicons/react/24/outline';
import { HOVER_ROW_ON_CARD, HOVER_ROW_ON_PAGE } from '@/components/ui/Card';
import type { TransactionItems } from '@/hooks/useTransactionItems';
import { attachmentsApi } from '@/lib/attachments';
import type { Attachment } from '@/types/attachment';

/**
 * A saved transaction's attachments as a list to open one from: the Pebble
 * inspector's section and the dialog a register row's paperclip opens. It
 * only lists; `AttachmentsSection` is the one that uploads and deletes.
 */

/** `load` for `useTransactionItems`: what a row's `attachmentCount` counts. */
export const loadTransactionAttachments = (transactionId: string): Promise<Attachment[]> =>
  attachmentsApi.list({ transactionId });

/** Where the list sits, which decides how a row of it lifts on hover. */
type ListSurface = 'page' | 'card';

export function transactionItemClass(surface: ListSurface): string {
  return `flex w-full min-w-0 items-center gap-2.5 rounded-xl px-2 py-1.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
    surface === 'page' ? HOVER_ROW_ON_PAGE : HOVER_ROW_ON_CARD
  }`;
}

export function TransactionItemsFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  const ta = useTranslations('attachments');
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="text-red-700 dark:text-red-300">{message}</span>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-full px-3 py-1 font-semibold text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-900/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        {ta('retry')}
      </button>
    </div>
  );
}

export function TransactionItemsLoading() {
  const tc = useTranslations('common');
  return (
    <p role="status" className="text-sm text-gray-500 dark:text-gray-400">
      {tc('loading')}
    </p>
  );
}

export function TransactionAttachmentList({
  attachments,
  surface,
  onOpen,
  'data-testid': testId,
}: {
  attachments: TransactionItems<Attachment>;
  surface: ListSurface;
  onOpen: (attachment: Attachment) => void;
  'data-testid'?: string;
}) {
  const ta = useTranslations('attachments');
  const { items, failed, retry } = attachments;
  if (failed) return <TransactionItemsFailed message={ta('loadFailed')} onRetry={retry} />;
  if (items === null) return <TransactionItemsLoading />;
  if (items.length === 0) return <p className="text-sm text-gray-500 dark:text-gray-400">{ta('empty')}</p>;
  return (
    <ul data-testid={testId} className="-mx-2 flex flex-col">
      {items.map((attachment) => {
        const Icon = attachment.contentType === 'application/pdf' ? DocumentIcon : PaperClipIcon;
        return (
          <li key={attachment.id}>
            <button
              type="button"
              className={transactionItemClass(surface)}
              aria-label={ta('preview.open', { name: attachment.filename })}
              onClick={() => onOpen(attachment)}
            >
              <Icon className="h-4 w-4 shrink-0 text-gray-500 dark:text-gray-400" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm text-blue-600 dark:text-blue-400">
                {attachment.filename}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
