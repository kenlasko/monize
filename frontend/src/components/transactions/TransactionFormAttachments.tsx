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
  /**
   * One above the other at every width. The Money style's docked form is a
   * narrow column on a wide window, where the side-by-side breakpoint would
   * squeeze the two into half of it each.
   */
  stacked?: boolean;
}

/** The transaction form's Attachments and Warranties lines, for every layout. */
export function TransactionFormAttachments({
  model,
  transaction,
  onOpenWarranty,
  onWarrantyLinked,
  stacked = false,
}: TransactionFormAttachmentsProps) {
  const {
    userId,
    selectedIsJoint,
    stagedAttachments,
    setStagedAttachments,
    showWarrantiesLine,
    addWarranty,
    isSavingForWarranty,
  } = model;

  return (
    <>
      {/* Attachments and Warranties side by side. Attachments: when editing,
          they are managed directly against the saved transaction; when
          creating, files are staged client-side and uploaded once the
          transaction has been created. Warranties linked to this purchase,
          and Add warranty: shown where there is one to list or the host can
          Add, never as a dead end. Neither is offered on a joint account's
          row (both are the reader's own), and an acting delegate sees no
          Warranties line. */}
      {!selectedIsJoint && (
        <div className={stacked ? 'grid grid-cols-1 gap-4' : 'grid grid-cols-1 md:grid-cols-2 gap-4'}>
          {transaction ? (
            <AttachmentsSection transactionId={transaction.id} />
          ) : (
            <AttachmentsSection
              stagedFiles={stagedAttachments}
              onStagedFilesChange={setStagedAttachments}
            />
          )}
          {/* A dividing line sets Warranties apart from Attachments: a rule
              above it when the two stack, and beside it when they share the
              line. */}
          {showWarrantiesLine && (
            <div
              data-testid="warranties-divider"
              className={
                stacked
                  ? 'border-t border-gray-200 pt-4 dark:border-gray-700'
                  : 'border-t border-gray-200 pt-4 dark:border-gray-700 md:border-t-0 md:border-l md:pt-0 md:pl-4'
              }
            >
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
            </div>
          )}
        </div>
      )}
    </>
  );
}
