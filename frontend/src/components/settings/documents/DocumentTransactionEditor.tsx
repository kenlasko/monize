'use client';

import { forwardRef, useCallback, useImperativeHandle } from 'react';
import dynamic from 'next/dynamic';
import toast from 'react-hot-toast';
import { useTranslations } from 'next-intl';
import { Modal } from '@/components/ui/Modal';
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog';
import { transactionModalProps } from '@/components/transactions/transaction-modal';
import { TransactionFormPlaceholder } from '@/components/transactions/TransactionFormPlaceholder';
import { useFormModal } from '@/hooks/useFormModal';
import { createLogger } from '@/lib/logger';
import { transactionsApi } from '@/lib/transactions';
import type { Transaction } from '@/types/transaction';

const logger = createLogger('DocumentTransactionEditor');

const TransactionForm = dynamic(
  () =>
    import('@/components/transactions/TransactionForm').then((m) => m.TransactionForm),
  { ssr: false, loading: TransactionFormPlaceholder },
);

export interface DocumentTransactionEditorHandle {
  /** Load the transaction by id and open the register's own edit form for it. */
  edit: (transactionId: string) => void;
}

interface DocumentTransactionEditorProps {
  onSaved: () => void;
  /** The id being loaded, so the row's button can show it. */
  onLoadingChange: (transactionId: string | null) => void;
}

/**
 * The register's `TransactionForm` in a `Modal` on the Documents page, so a
 * correction never costs the reader their place. The row carries only labels,
 * so the full transaction is read by id first; a failed read says so.
 */
export const DocumentTransactionEditor = forwardRef<
  DocumentTransactionEditorHandle,
  DocumentTransactionEditorProps
>(function DocumentTransactionEditor({ onSaved, onLoadingChange }, ref) {
  const t = useTranslations('settings.documents');
  const tt = useTranslations('transactions');
  const {
    showForm,
    editingItem,
    openEdit,
    close,
    modalProps,
    setFormDirty,
    unsavedChangesDialog,
    formSubmitRef,
  } = useFormModal<Transaction>();

  const edit = useCallback(
    (transactionId: string) => {
      onLoadingChange(transactionId);
      transactionsApi
        .getById(transactionId)
        .then(openEdit)
        .catch((error) => {
          logger.error(error);
          toast.error(t('transactionLoadFailed'));
        })
        .finally(() => {
          onLoadingChange(null);
        });
    },
    [onLoadingChange, openEdit, t],
  );

  useImperativeHandle(ref, () => ({ edit }), [edit]);

  return (
    <>
      <Modal
        isOpen={showForm}
        onClose={close}
        {...modalProps}
        {...transactionModalProps}
        title={tt('page.editModal.editTitle')}
      >
        {showForm && editingItem && (
          <TransactionForm
            transaction={editingItem}
            onSuccess={() => {
              close();
              onSaved();
            }}
            onCancel={close}
            onDirtyChange={setFormDirty}
            submitRef={formSubmitRef}
          />
        )}
      </Modal>
      <UnsavedChangesDialog {...unsavedChangesDialog} />
    </>
  );
});
