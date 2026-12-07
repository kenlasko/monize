'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { emailReceiptsApi } from '@/lib/email-receipts-api';
import { getErrorMessage } from '@/lib/errors';
import type {
  EmailReceiptAttachmentsStatus,
  EmailReceiptDisplayState,
  EmailReceiptListItem,
} from '@/types/email-receipts';

/** The outcomes "Attach again" resets; `pending` and `attached` are not offered it. */
const RETRYABLE: ReadonlySet<EmailReceiptAttachmentsStatus> = new Set(['partial', 'unavailable', 'failed']);

/** The request states that can still end in an approval; a dismissed or expired one cannot. */
const AWAITING_APPROVAL: ReadonlySet<EmailReceiptDisplayState> = new Set(['proposed', 'pending_ai']);

type ReceiptPdfFields = Pick<
  EmailReceiptListItem,
  'id' | 'displayState' | 'pdfCount' | 'attachmentsStatus' | 'attachmentsReason' | 'mailboxAttachPdfs'
>;

interface ReceiptPdfAttachmentsProps {
  receipt: ReceiptPdfFields;
  /** "Attach again" ran: the dialog reloads the email to show its new outcome. */
  onAttached: () => void;
}

/**
 * What became of the PDFs an email carries
 * (docs/future-plans/email-receipt-attachments.md section 5): attached to the
 * transaction once its proposal is approved, or why not, with "Attach again"
 * after an outcome the reader can repair.
 *
 * Nothing renders for an email whose manifest was not recorded (`pdfCount`
 * null: an archive import, a mailbox with the switch off, an email stored
 * before the feature), that carries no PDF, or whose proposal can no longer be
 * approved (dismissed, expired): there is nothing to attach, and saying the
 * PDFs will be attached would promise what cannot happen. While the mailbox's
 * switch is off no attach step runs, so the email says that instead of
 * "waiting", and "Attach again" (which needs the step) is not offered.
 */
export function ReceiptPdfAttachments({ receipt, onAttached }: ReceiptPdfAttachmentsProps) {
  const t = useTranslations('emailReceipts.detail.pdfs');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const count = receipt.pdfCount ?? null;
  if (count === null || count === 0) return null;

  const status = receipt.attachmentsStatus ?? null;
  const reason = receipt.attachmentsReason ?? null;
  const applied = receipt.displayState === 'applied';
  // Absent (an older server) reads as on: that server had no switch.
  const switchedOn = receipt.mailboxAttachPdfs !== false;
  const retryable = status !== null && RETRYABLE.has(status);

  let message: string;
  if (status === 'attached') {
    message = t('attached', { count });
  } else if (retryable) {
    const reasonKey = reason === null ? null : `reasons.${reason}`;
    message = reasonKey !== null && t.has(reasonKey) ? t(reasonKey) : t(`statusFallback.${status}`);
  } else if (status === 'pending' || applied) {
    message = switchedOn ? t('waiting', { count }) : t('switchedOff');
  } else if (receipt.displayState !== null && AWAITING_APPROVAL.has(receipt.displayState)) {
    message = t('beforeApproval', { count });
  } else {
    return null;
  }
  const canRetry = retryable && applied && switchedOn;

  const handleAttachAgain = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await emailReceiptsApi.receipts.attachPdfs(receipt.id);
      toast.success(result.busy ? t('attachBusy') : t('attachRan'));
      onAttached();
    } catch (failure) {
      setError(getErrorMessage(failure, t('attachFailed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="receipt-pdfs-heading" className="space-y-2">
      <h3 id="receipt-pdfs-heading" className="text-sm font-semibold text-gray-900 dark:text-gray-100">
        {t('heading')}
      </h3>
      <div className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between">
        <p className="min-w-0 text-gray-700 dark:text-gray-300" data-testid="receipt-pdfs-status">
          {message}
        </p>
        {canRetry && (
          <Button variant="outline" size="sm" isLoading={busy} disabled={busy} onClick={() => void handleAttachAgain()}>
            {t('attachAgain')}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}
