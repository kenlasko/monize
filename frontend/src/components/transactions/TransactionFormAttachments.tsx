'use client';

import type { Transaction } from '@/types/transaction';
import { isLinkablePurchase } from '@/lib/warranties';
import { AttachmentsSection } from './AttachmentsSection';
import { TransactionWarrantiesLine } from './TransactionWarrantiesLine';
import type { TransactionFormModel } from './useTransactionFormModel';

interface TransactionFormAttachmentsProps {
  model: TransactionFormModel;
  transaction?: Transaction;
  onOpenWarranty?: (warrantyId: string) => void;
  onWarrantyLinked?: () => void;
  /** A file was saved to or removed from the transaction; the host refreshes the row's count. */
  onAttachmentsChanged?: () => void;
}

/**
 * The transaction form's Attachments section. When editing, attachments are
 * managed directly against the saved transaction; when creating, files are
 * staged client-side and uploaded once the transaction has been created.
 */
export function TransactionFormAttachmentsField({
  model,
  transaction,
  onAttachmentsChanged,
}: Pick<TransactionFormAttachmentsProps, 'model' | 'transaction' | 'onAttachmentsChanged'>) {
  return transaction ? (
    <AttachmentsSection transactionId={transaction.id} onChanged={onAttachmentsChanged} />
  ) : (
    <AttachmentsSection
      stagedFiles={model.stagedAttachments}
      onStagedFilesChange={model.setStagedAttachments}
    />
  );
}

/**
 * The warranties linked to this purchase, and Add warranty. A layout draws it
 * only where the model's `showWarrantiesLine` says there is one to list or the
 * host can Add, never as a dead end.
 */
export function TransactionFormWarrantiesField({
  model,
  transaction,
  onOpenWarranty,
  onWarrantyLinked,
}: TransactionFormAttachmentsProps) {
  const { userId, addWarranty, isSavingForWarranty } = model;
  return (
    <TransactionWarrantiesLine
      transaction={transaction}
      onAddWarranty={addWarranty}
      isAdding={isSavingForWarranty}
      onOpenWarranty={onOpenWarranty}
      canLink={
        transaction !== undefined && onWarrantyLinked !== undefined && isLinkablePurchase(transaction, userId)
      }
      onLinked={onWarrantyLinked}
    />
  );
}

/**
 * Attachments over Warranties, for the MS Money style's docked form: one above
 * the other at every width, because that form is a narrow column on a wide
 * window. The standard form lays the same two out in `TransactionFormSections`.
 * Neither is offered on a joint account's row (both are the reader's own).
 */
export function TransactionFormAttachments(props: TransactionFormAttachmentsProps) {
  const { model, transaction, onAttachmentsChanged } = props;
  if (model.selectedIsJoint) return null;
  return (
    <div className="grid grid-cols-1 gap-4">
      <TransactionFormAttachmentsField
        model={model}
        transaction={transaction}
        onAttachmentsChanged={onAttachmentsChanged}
      />
      {model.showWarrantiesLine && (
        <div
          data-testid="warranties-divider"
          className="border-t border-gray-200 pt-4 dark:border-gray-700"
        >
          <TransactionFormWarrantiesField {...props} />
        </div>
      )}
    </div>
  );
}
