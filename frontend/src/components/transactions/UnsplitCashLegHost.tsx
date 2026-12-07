'use client';

import { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { showErrorToast } from '@/lib/errors';
import { useUnsplitCashLegStore } from '@/store/unsplitCashLegStore';

/**
 * Stands in for the dialog when its chunk cannot be fetched (a stale tab
 * after a deploy, a lost connection): the surface handed its refusal over
 * and showed nothing itself, so the refusal is shown here, as the toast the
 * surface would have shown, and the offer closes.
 */
function UnsplitCashLegUnavailable() {
  const t = useTranslations('transactions');
  const request = useUnsplitCashLegStore((s) => s.request);
  const close = useUnsplitCashLegStore((s) => s.close);
  useEffect(() => {
    if (!request) return;
    showErrorToast(request.error, t('unsplitCashLeg.failed'));
    close();
  }, [request, close, t]);
  return null;
}

// Fetched only when a refusal asks for it, like the command palette.
const UnsplitCashLegDialog = dynamic(
  () =>
    import('./UnsplitCashLegDialog')
      .then((m) => m.UnsplitCashLegDialog)
      .catch(() => UnsplitCashLegUnavailable),
  { ssr: false },
);

/**
 * Mounted once in the authenticated shell: the dialog that answers an
 * INVESTMENT_CASH_LEG_SPLIT refusal from whichever surface met it
 * (`offerUnsplitForRefusal`). A refusal naming several cash sides shows them
 * one after another; each is keyed by its row, so the next starts clean.
 */
export function UnsplitCashLegHost() {
  const request = useUnsplitCashLegStore((s) => s.request);
  const committed = useUnsplitCashLegStore((s) => s.committed);
  const close = useUnsplitCashLegStore((s) => s.close);
  if (!request) return null;
  const [cashTransactionId] = request.cashTransactionIds;
  return (
    <UnsplitCashLegDialog
      key={cashTransactionId}
      cashTransactionId={cashTransactionId}
      position={{
        current: request.total - request.cashTransactionIds.length + 1,
        total: request.total,
      }}
      onClose={close}
      onDone={committed}
    />
  );
}
