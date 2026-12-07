'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AxiosError } from 'axios';
import toast from 'react-hot-toast';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { KeyValueList } from '@/components/ui/KeyValueList';
import { useNumberFormat } from '@/hooks/useNumberFormat';
import { useDateFormat } from '@/hooks/useDateFormat';
import { transactionsApi } from '@/lib/transactions';
import { getErrorMessage, showErrorToast } from '@/lib/errors';
import type { UnsplitCashLegPreview } from '@/types/transaction';
import {
  reconciledLegAccounts,
  removesTransferLegs,
  unsplitCashLegLineText,
} from './unsplit-cash-leg-line';

interface UnsplitCashLegDialogProps {
  /** The split cash side a refused write of its trade named. */
  cashTransactionId: string;
  /** Where this one sits when the refusal named several ("1 of 2"). */
  position?: { current: number; total: number };
  /** Cancel: nothing more is un-split. */
  onClose: () => void;
  /** This one was un-split: the host shows the next, or closes and reloads the surface. */
  onDone?: () => void;
}

/** The preview, or why it could not be read, for the id that asked for it. */
type Loaded =
  | { id: string; preview: UnsplitCashLegPreview }
  | { id: string; error: string };

/**
 * Offers to un-split an investment's cash side when a write of its trade was
 * refused with INVESTMENT_CASH_LEG_SPLIT. It lists what the commit removes
 * from `GET /transactions/:id/unsplit-cash-leg` (the lines, the account each
 * transfer line's transaction sits in, the amount that stays) and commits
 * through `POST` on the same path, the one service method the assistant and
 * MCP cards commit through too.
 */
export function UnsplitCashLegDialog({
  cashTransactionId,
  position,
  onClose,
  onDone,
}: UnsplitCashLegDialogProps) {
  const t = useTranslations('transactions');
  const { formatCurrency } = useNumberFormat();
  const { formatDate } = useDateFormat();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Bumped when the commit was refused because the row changed after the
  // preview was read: the preview is read again before anything is offered.
  const [previewRound, setPreviewRound] = useState(0);
  const [changedSincePreview, setChangedSincePreview] = useState(false);

  useEffect(() => {
    let current = true;
    transactionsApi
      .previewUnsplitCashLeg(cashTransactionId)
      .then((preview) => {
        if (current) setLoaded({ id: cashTransactionId, preview });
      })
      .catch((error: unknown) => {
        if (current) {
          setLoaded({
            id: cashTransactionId,
            error: getErrorMessage(error, t('unsplitCashLeg.loadFailed')),
          });
        }
      });
    return () => {
      current = false;
    };
  }, [cashTransactionId, previewRound, t]);

  // A response for another id (the dialog reopened on a second refusal) is
  // not this one's: it reads as still loading.
  const state = loaded?.id === cashTransactionId ? loaded : null;
  const preview = state && 'preview' in state ? state.preview : null;

  const handleConfirm = async () => {
    if (!preview) return;
    setSubmitting(true);
    try {
      // The revision the lines on screen were read at: a row changed since
      // is refused before anything is removed.
      await transactionsApi.unsplitCashLeg(cashTransactionId, preview.revision);
      // "Make your change again" only once the last one is done: before it,
      // the change would be refused again on the next.
      const isLast = !position || position.current >= position.total;
      if (isLast) toast.success(t('unsplitCashLeg.success'));
      onDone?.();
    } catch (error) {
      if (error instanceof AxiosError && error.response?.status === 409) {
        // What was shown is no longer what the commit would remove: read it
        // again and ask once more, rather than committing something unseen.
        setLoaded(null);
        setChangedSincePreview(true);
        setPreviewRound((round) => round + 1);
      } else {
        showErrorToast(error, t('unsplitCashLeg.failed'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const money = (amount: number) => formatCurrency(amount, preview?.currencyCode);

  return (
    <Modal
      isOpen
      onClose={submitting ? undefined : onClose}
      maxWidth="md"
      padding="md"
      title={t('unsplitCashLeg.title')}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={submitting}>
            {preview ? t('unsplitCashLeg.cancel') : t('unsplitCashLeg.close')}
          </Button>
          {preview && (
            <Button variant="danger" onClick={handleConfirm} isLoading={submitting}>
              {t('unsplitCashLeg.confirm')}
            </Button>
          )}
        </>
      }
    >
      {!state && (
        <div
          className="h-32 rounded-md bg-gray-100 dark:bg-gray-700/50 animate-pulse skeleton-shimmer motion-reduce:animate-none"
          data-testid="unsplit-cash-leg-loading"
        />
      )}
      {state && 'error' in state && (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {state.error}
        </p>
      )}
      {preview && (
        <div className="space-y-4">
          {position && position.total > 1 && (
            <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
              {t('unsplitCashLeg.progress', { current: position.current, total: position.total })}
            </p>
          )}
          {changedSincePreview && (
            <p className="text-sm text-amber-700 dark:text-amber-400" role="status">
              {t('unsplitCashLeg.changedSincePreview')}
            </p>
          )}
          <p className="text-sm text-gray-600 dark:text-gray-300">{t('unsplitCashLeg.question')}</p>
          <KeyValueList
            rows={[
              { key: 'account', label: t('unsplitCashLeg.account'), value: preview.accountName },
              {
                key: 'date',
                label: t('unsplitCashLeg.date'),
                value: formatDate(preview.transactionDate),
              },
              { key: 'payee', label: t('unsplitCashLeg.payee'), value: preview.payeeName },
              {
                key: 'amount',
                label: t('unsplitCashLeg.amount'),
                value: t('unsplitCashLeg.amountUnchanged', { amount: money(preview.amount) }),
              },
            ]}
          />
          <div>
            <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">
              {t('unsplitCashLeg.linesRemoved')}
            </h3>
            <ul className="mt-1 space-y-1 text-sm text-gray-700 dark:text-gray-300">
              {preview.lines.map((line) => (
                <li key={line.splitId}>{unsplitCashLegLineText(line, t, money)}</li>
              ))}
            </ul>
          </div>
          {removesTransferLegs(preview.lines) && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {t('unsplitCashLeg.transferNote')}
            </p>
          )}
          {preview.isReconciled && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {t('unsplitCashLeg.reconciledNote')}
            </p>
          )}
          {reconciledLegAccounts(preview.lines, t).map((account) => (
            <p key={account} className="text-xs text-amber-700 dark:text-amber-400">
              {t('unsplitCashLeg.reconciledLegNote', { account })}
            </p>
          ))}
        </div>
      )}
    </Modal>
  );
}
