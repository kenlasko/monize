'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { FormActions } from '@/components/ui/FormActions';
import { AttachmentPreviewDialog } from '@/components/transactions/AttachmentPreviewDialog';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { attachmentsApi } from '@/lib/attachments';
import { getErrorMessage } from '@/lib/errors';
import { newClientId } from '@/lib/client-id';
import { DOCUMENT_KINDS, type DocumentKind, type WarrantyDocumentCandidate } from '@/types/attachment';
import { useWarrantyDocumentCandidates } from './useWarrantyDocumentCandidates';
import { WarrantyDocumentCandidateRow } from './WarrantyDocumentCandidateRow';

/** How long the typed search rests before it becomes a request. */
export const ADD_EXISTING_SEARCH_DEBOUNCE_MS = 300;

interface WarrantyAddExistingDocumentProps {
  warrantyId: string;
  onClose: () => void;
  /** The copy is saved; the list should load it. */
  onAdded: () => void;
}

/**
 * Adds a document the reader already uploaded, to a transaction or another
 * warranty, to this warranty (issue 2818).
 *
 * One step: every document the warranty can take is listed directly, each
 * row naming where it is now (the purchase's payee, date and amount, or the
 * other warranty), newest purchase first and a page at a time, so the first
 * rows show at once and more load as the list is scrolled. Choosing a row
 * keeps it marked and shows it, with Preview and its type, beside Add.
 *
 * The linked purchase's attachments are not offered: the warranty already
 * lists them, reached rather than copied. Anything else is copied by the
 * server (an attachment has one parent), so the source keeps its file.
 */
export function WarrantyAddExistingDocument({ warrantyId, onClose, onAdded }: WarrantyAddExistingDocumentProps) {
  const t = useTranslations('warranties');
  const [draft, setDraft] = useState('');
  const search = useDebouncedValue(draft.trim(), ADD_EXISTING_SEARCH_DEBOUNCE_MS);
  const candidates = useWarrantyDocumentCandidates(warrantyId, search);
  const [chosen, setChosen] = useState<WarrantyDocumentCandidate | null>(null);
  const [kind, setKind] = useState<DocumentKind>('receipt');
  const [preview, setPreview] = useState(false);
  // One per choice: a retry of the same copy is answered by the server with
  // the first one, and a different file or type is a new request.
  const [operationId, setOperationId] = useState(() => newClientId());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scroller = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const { loadMore, hasMore, loading, failed } = candidates;
  const canLoadMore = hasMore && !loading && !failed;

  // More rows as the end of the list scrolls into view; the Load More button
  // below does the same for a reader (or a browser) that does not scroll.
  useEffect(() => {
    const node = sentinel.current;
    if (!node || !canLoadMore || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { root: scroller.current, rootMargin: '0px 0px 120px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [canLoadMore, loadMore]);

  const choose = (candidate: WarrantyDocumentCandidate) => {
    setChosen(candidate);
    setError(null);
    setOperationId(newClientId());
    // A warranty's document says what it is, and so does a purchase's
    // attachment whose type was set on a linked warranty (issue 2840). A
    // transaction's attachment still at "other" starts as a receipt, never as
    // the type an earlier choice left behind.
    setKind(
      candidate.source.kind === 'warranty' || candidate.documentKind !== 'other'
        ? candidate.documentKind
        : 'receipt',
    );
  };

  const add = async () => {
    if (busy || !chosen) return;
    setBusy(true);
    setError(null);
    try {
      await attachmentsApi.copyToWarranty(warrantyId, chosen.id, kind, operationId);
      onAdded();
      onClose();
    } catch (cause) {
      setError(getErrorMessage(cause, t('documents.addExistingFailed')));
    } finally {
      setBusy(false);
    }
  };

  const items = candidates.items;
  let status = null;
  if (items === null && failed) {
    status = (
      <div role="alert" className="space-y-2">
        <p className="text-sm text-red-600 dark:text-red-400">{t('documents.addExistingLoadFailed')}</p>
        <Button type="button" variant="outline" size="sm" onClick={candidates.retry}>
          {t('documents.addExistingRetry')}
        </Button>
      </div>
    );
  } else if (items === null) {
    status = <LoadingSpinner text={t('documents.addExistingLoading')} />;
  } else if (items.length === 0) {
    status = (
      <p className="text-sm text-gray-500 dark:text-gray-400">
        {search === '' ? t('documents.addExistingNone') : t('documents.addExistingNoMatch')}
      </p>
    );
  }

  return (
    <>
      <Modal
        isOpen
        title={t('documents.addExistingTitle')}
        description={t('documents.addExistingHelp')}
        padding="none"
        className="p-6"
        maxWidth="lg"
        onClose={busy ? undefined : onClose}
      >
        <div className="space-y-4">
          <Input
            id="warranty-add-existing-search"
            type="search"
            aria-label={t('documents.addExistingSearch')}
            placeholder={t('documents.addExistingSearch')}
            value={draft}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => setDraft(event.target.value)}
          />
          {status ?? (
            <div
              ref={scroller}
              className="scrollbar-slim max-h-80 overflow-y-auto rounded-lg border border-gray-200 dark:border-gray-700"
            >
              <ul aria-label={t('documents.addExistingListLabel')} className="space-y-1 p-1">
                {(items ?? []).map((candidate) => (
                  <li key={candidate.id}>
                    <WarrantyDocumentCandidateRow
                      candidate={candidate}
                      selected={chosen?.id === candidate.id}
                      onChoose={() => choose(candidate)}
                    />
                  </li>
                ))}
              </ul>
              <div ref={sentinel} aria-hidden="true" />
              {loading && <LoadingSpinner text={t('documents.addExistingLoadingMore')} />}
              {failed && (
                <div role="alert" className="space-y-2 p-3">
                  <p className="text-sm text-red-600 dark:text-red-400">{t('documents.addExistingLoadFailed')}</p>
                  <Button type="button" variant="outline" size="sm" onClick={candidates.retry}>
                    {t('documents.addExistingRetry')}
                  </Button>
                </div>
              )}
              {canLoadMore && (
                <div className="p-2">
                  <Button type="button" variant="outline" size="sm" className="w-full" onClick={loadMore}>
                    {t('documents.addExistingLoadMore')}
                  </Button>
                </div>
              )}
            </div>
          )}
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              event.stopPropagation();
              void add();
            }}
          >
            {error && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
            {chosen ? (
              <div className="space-y-3 rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 break-words text-sm font-medium text-gray-900 dark:text-gray-100">
                    {t('documents.addExistingSelected', { name: chosen.filename })}
                  </p>
                  <Button type="button" variant="outline" size="sm" onClick={() => setPreview(true)}>
                    {t('documents.preview')}
                  </Button>
                </div>
                <Select
                  label={t('documents.addExistingKind')}
                  value={kind}
                  options={DOCUMENT_KINDS.map((option) => ({
                    value: option,
                    label: t(`documents.kinds.${option}`),
                  }))}
                  onChange={(event) => {
                    setKind(event.target.value as DocumentKind);
                    setOperationId(newClientId());
                  }}
                />
              </div>
            ) : (
              <p className="text-sm text-gray-500 dark:text-gray-400">{t('documents.addExistingChooseHint')}</p>
            )}
            <FormActions
              onCancel={onClose}
              submitLabel={t('documents.addExistingSubmit')}
              isSubmitting={busy}
              submitDisabled={!chosen}
            />
          </form>
        </div>
      </Modal>
      {preview && chosen && (
        <AttachmentPreviewDialog isOpen target={{ kind: 'saved', attachment: chosen }} onClose={() => setPreview(false)} />
      )}
    </>
  );
}
