import type { ReactNode } from 'react';
import { AttachmentBadge } from '@/components/transactions/AttachmentBadge';
import { WarrantyBadge, rowHasWarranties } from '@/components/transactions/WarrantyBadge';
import type { Transaction } from '@/types/transaction';

/**
 * A register row's attachment count and warranty badges, or `empty` when it
 * has neither. One component for the tier row's Attachments cell and the
 * Money row's memo line.
 */
export function RegisterAttachmentBadges({
  transaction,
  empty = null,
  onOpenAttachments,
}: {
  transaction: Transaction;
  empty?: ReactNode;
  /** Opens the row's files from its paperclip; omitted, the paperclip is a plain mark. */
  onOpenAttachments?: (transaction: Transaction) => void;
}) {
  const attachments =
    transaction.attachmentCount && transaction.attachmentCount > 0 ? (
      <AttachmentBadge
        count={transaction.attachmentCount}
        onOpen={onOpenAttachments && (() => onOpenAttachments(transaction))}
      />
    ) : null;
  if (rowHasWarranties(transaction)) {
    return (
      <span className="inline-flex items-center gap-2">
        {attachments}
        <WarrantyBadge count={transaction.warrantyCount!} />
      </span>
    );
  }
  return attachments ?? <>{empty}</>;
}

/** Whether the row has an attachment or a warranty to badge. */
export function rowHasAttachmentBadges(transaction: Transaction): boolean {
  return (
    (!!transaction.attachmentCount && transaction.attachmentCount > 0) ||
    rowHasWarranties(transaction)
  );
}
