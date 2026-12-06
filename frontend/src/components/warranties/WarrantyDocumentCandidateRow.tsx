'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { DocumentTextIcon, PaperClipIcon } from '@heroicons/react/24/outline';
import { HOVER_ROW_ON_CARD } from '@/components/ui/Card';
import { useDateFormat } from '@/hooks/useDateFormat';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { attachmentDownloadUrl } from '@/lib/attachments';
import { cn } from '@/lib/utils';
import type { WarrantyDocumentCandidate } from '@/types/attachment';

interface WarrantyDocumentCandidateRowProps {
  candidate: WarrantyDocumentCandidate;
  selected: boolean;
  onChoose: () => void;
}

/**
 * One document in "Add Existing": the file, and where it is now. The whole
 * row is the choice (a pressed toggle), and it stays marked while chosen, so
 * the reader can see which file Add will take. Everything in it is text: a
 * control inside a button is one nobody can reach.
 */
export function WarrantyDocumentCandidateRow({ candidate, selected, onChoose }: WarrantyDocumentCandidateRowProps) {
  const t = useTranslations('warranties');
  const { formatDate } = useDateFormat();
  const { formatCurrency } = useNumberFormat();
  const [thumbFailed, setThumbFailed] = useState(false);
  const { source } = candidate;

  let origin: string;
  let date: string | null;
  let amount: string | null = null;
  if (source.kind === 'warranty') {
    origin = t('documents.addExistingFromWarranty', { name: source.name ?? '' });
    date = source.purchaseDate;
  } else {
    // A payee names the purchase best; a row without one is named by what it
    // says it was for.
    const label = source.payeeName ?? source.description;
    origin = label
      ? t('documents.addExistingFromTransaction', { payee: label })
      : t('documents.addExistingFromTransactionUnknown');
    date = source.date;
    if (source.amount !== null && source.currencyCode !== null) {
      amount = formatCurrency(source.amount, source.currencyCode);
    }
  }
  const showThumb = candidate.contentType.startsWith('image/') && !thumbFailed;

  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onChoose}
      className={cn(
        'flex w-full items-center gap-3 rounded-md border p-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500',
        selected
          ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500 dark:border-blue-400 dark:bg-blue-900/30 dark:ring-blue-400'
          : cn('border-transparent', HOVER_ROW_ON_CARD),
      )}
    >
      {showThumb ? (
        // Served from our own backend; next/image adds no value and cannot
        // follow the onError fallback.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={attachmentDownloadUrl(candidate.id)}
          alt=""
          loading="lazy"
          className="h-10 w-10 shrink-0 rounded object-cover"
          onError={() => setThumbFailed(true)}
        />
      ) : (
        <span
          aria-hidden="true"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-gray-100 dark:bg-gray-700"
        >
          {candidate.contentType === 'application/pdf' ? (
            <DocumentTextIcon className="h-5 w-5 text-gray-500 dark:text-gray-400" />
          ) : (
            <PaperClipIcon className="h-5 w-5 text-gray-500 dark:text-gray-400" />
          )}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-gray-900 dark:text-gray-100">
          {candidate.filename}
        </span>
        <span className="block truncate text-xs text-gray-600 dark:text-gray-400">{origin}</span>
        {(date !== null || amount !== null) && (
          <span className="flex flex-wrap justify-between gap-x-2 text-xs text-gray-500 dark:text-gray-400">
            {date !== null && <span>{formatDate(date)}</span>}
            {amount !== null && <span>{amount}</span>}
          </span>
        )}
      </span>
      {selected && (
        <span className="shrink-0 text-xs font-medium text-blue-700 dark:text-blue-300">
          {t('documents.addExistingChosen')}
        </span>
      )}
    </button>
  );
}
