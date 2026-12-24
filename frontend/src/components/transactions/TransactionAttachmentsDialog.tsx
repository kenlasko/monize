'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useTransactionItems } from '@/hooks/useTransactionItems';
import type { Transaction } from '@/types/transaction';
import { AttachmentPreviewDialog, type PreviewTarget } from './AttachmentPreviewDialog';
import { loadTransactionAttachments, TransactionAttachmentList } from './TransactionAttachmentList';

/**
 * What a register row's paperclip opens, without opening the transaction: the
 * preview itself for a row with one file, a list to open one from for a row
 * with several. The register mounts it for the row clicked and unmounts it on
 * close.
 *
 * The row's own count picks the window before the list has loaded, so the
 * window never changes shape under the reader and only one history entry is
 * pushed: a single file's window waits inside the preview's frame, and where
 * the count was out of date that frame holds the list instead.
 */
export function TransactionAttachmentsDialog({
  transaction,
  onClose,
}: {
  transaction: Pick<Transaction, 'id' | 'attachmentCount'>;
  onClose: () => void;
}) {
  const t = useTranslations('attachments');
  const tCommon = useTranslations('common');
  const count = transaction.attachmentCount ?? 0;
  const attachments = useTransactionItems(transaction.id, count, loadTransactionAttachments);
  const [picked, setPicked] = useState<PreviewTarget | null>(null);

  const list = (
    <TransactionAttachmentList
      attachments={attachments}
      surface="card"
      data-testid="transaction-attachments-list"
      onOpen={(attachment) => setPicked({ kind: 'saved', attachment })}
    />
  );
  const pickedPreview = (
    <AttachmentPreviewDialog isOpen={picked !== null} target={picked} onClose={() => setPicked(null)} />
  );

  if (count === 1) {
    const only = attachments.items?.length === 1 ? attachments.items[0] : null;
    return (
      <>
        <AttachmentPreviewDialog
          isOpen
          target={only && { kind: 'saved', attachment: only }}
          placeholder={{ title: t('title'), body: list }}
          onClose={onClose}
        />
        {pickedPreview}
      </>
    );
  }

  return (
    <>
      <Modal
        isOpen
        onClose={onClose}
        title={t('title')}
        maxWidth="md"
        padding="md"
        pushHistory
        footer={
          <Button type="button" variant="outline" onClick={onClose}>
            {tCommon('close')}
          </Button>
        }
      >
        {list}
      </Modal>
      {pickedPreview}
    </>
  );
}
