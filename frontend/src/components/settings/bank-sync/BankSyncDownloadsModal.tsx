'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { isAxiosError } from 'axios';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Modal } from '@/components/ui/Modal';
import { useDateFormat } from '@/hooks/useDateFormat';
import { bankSyncApi } from '@/lib/bank-sync';
import { getErrorMessage } from '@/lib/errors';
import type { BankSyncDownloadedTransactions } from '@/types/bank-sync';
import { BankSyncDownloadedList } from './BankSyncDownloadedList';

interface BankSyncDownloadsModalProps {
  isOpen: boolean;
  bankAccountId: string;
  /** The Monize account the rows belong to, by name. */
  accountName: string;
  /** Whether the connection can sync, which decides what an empty list tells the person to do. */
  connectionActive: boolean;
  /** Whether the first import is still to confirm, so no sync takes a new row before that. */
  needsPreview: boolean;
  onClose: () => void;
  /** An exception was taken back: the account can have a row to review now. */
  onExceptionRemoved: () => Promise<void> | void;
}

/** One read of the list: settled, with its answer or with the error that stopped it. */
type Loaded =
  | { state: 'loading' }
  | { state: 'failed'; error: unknown }
  | { state: 'ready'; list: BankSyncDownloadedTransactions };

/**
 * "Downloaded transactions" (docs/specs/bank-sync.md section 7c): what the last
 * download of one bank account held and what happened to each row.
 *
 * Opening it reads Monize alone: no request to the bank, nothing written and no
 * lease, so it opens while a sync runs and after the consent ended. The one
 * thing it can change is an exception, by its own button.
 */
export function BankSyncDownloadsModal({
  isOpen,
  bankAccountId,
  accountName,
  connectionActive,
  needsPreview,
  onClose,
  onExceptionRemoved,
}: BankSyncDownloadsModalProps) {
  const t = useTranslations('settings.bankSync.downloads');
  const tPreview = useTranslations('settings.bankSync.preview');
  const { formatDate, formatDateTime } = useDateFormat();
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [removingKey, setRemovingKey] = useState<string | null>(null);
  // The read the modal is waiting for; an answer to an older one is dropped.
  const latestRequest = useRef(0);

  const load = useCallback(() => {
    const request = ++latestRequest.current;
    const settle = (next: Loaded) => {
      if (request === latestRequest.current) setLoaded(next);
    };
    return bankSyncApi.getDownloadedTransactions(bankAccountId).then(
      (list) => settle({ state: 'ready', list }),
      (error: unknown) => settle({ state: 'failed', error }),
    );
  }, [bankAccountId]);

  useEffect(() => {
    void load();
  }, [load]);

  // The account shows its Review button only while it syncs.
  const waitingMessage = !connectionActive
    ? 'removedWaitingInactive'
    : needsPreview
      ? 'removedWaitingFirst'
      : 'removedWaiting';

  const handleRemove = async (key: string) => {
    setRemovingKey(key);
    try {
      const { removed, waiting = 0 } = await bankSyncApi.removeExceptions(bankAccountId, [key]);
      toast.success(
        removed === 0
          ? tPreview('exceptions.removedNone')
          : t(waiting === 0 ? 'removed' : waitingMessage),
      );
      // The list stays on screen while it is read again.
      await Promise.all([load(), onExceptionRemoved()]);
    } catch (error) {
      toast.error(getErrorMessage(error, tPreview('exceptions.removeFailed')));
      // A sync can have replaced the list since it was read, which the server
      // refuses: show what it holds now.
      if (isAxiosError(error) && error.response?.status === 409) await load();
    } finally {
      setRemovingKey(null);
    }
  };

  const list = loaded.state === 'ready' ? loaded.list : null;
  const download = list?.download ?? null;
  const missing = list?.missing ?? 'none';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t('title', { account: accountName })}
      description={t('description')}
      padding="md"
      maxWidth="6xl"
      fullScreenOnPhone
      fixedHeight
      pushHistory
      footer={
        <Button type="button" variant="outline" onClick={onClose}>
          {tPreview('close')}
        </Button>
      }
    >
      {loaded.state === 'loading' && (
        <div className="flex items-center gap-2 py-8 text-sm text-gray-600 dark:text-gray-300">
          <LoadingSpinner />
          <span>{t('loading')}</span>
        </div>
      )}
      {loaded.state === 'failed' && (
        <div className="space-y-3 py-4">
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {getErrorMessage(loaded.error, t('loadFailed'))}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setLoaded({ state: 'loading' });
              void load();
            }}
          >
            {tPreview('retry')}
          </Button>
        </div>
      )}
      {list && !download && (
        <EmptyState
          title={t(`empty.${missing}`)}
          description={t(`empty.${missing}${connectionActive ? 'Help' : 'HelpInactive'}`)}
        />
      )}
      {list && download && (
        <>
          <div className="mb-3 shrink-0 space-y-1 text-sm text-gray-600 dark:text-gray-300">
            <p role="status">
              {t('downloadedAt', {
                time: formatDateTime(download.fetchedAt),
                from: formatDate(download.dateFrom),
                to: formatDate(download.dateTo),
              })}
            </p>
            {download.pending > 0 && <p>{t('pending', { count: download.pending })}</p>}
          </div>
          <BankSyncDownloadedList
            rows={download.rows}
            pending={download.pending}
            accountCurrency={list.currencyCode}
            needsPreview={needsPreview}
            removingKey={removingKey}
            onRemoveException={(key) => void handleRemove(key)}
          />
        </>
      )}
    </Modal>
  );
}
