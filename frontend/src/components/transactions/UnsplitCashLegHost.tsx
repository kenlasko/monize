'use client';

import dynamic from 'next/dynamic';
import { useUnsplitCashLegStore } from '@/store/unsplitCashLegStore';

// Fetched only when a refusal asks for it, like the command palette.
const UnsplitCashLegDialog = dynamic(
  () => import('./UnsplitCashLegDialog').then((m) => m.UnsplitCashLegDialog),
  { ssr: false },
);

/**
 * Mounted once in the authenticated shell: the dialog that answers an
 * INVESTMENT_CASH_LEG_SPLIT refusal from whichever surface met it
 * (`offerUnsplitForRefusal`). Keyed by the row, so a second offer starts clean.
 */
export function UnsplitCashLegHost() {
  const request = useUnsplitCashLegStore((s) => s.request);
  const close = useUnsplitCashLegStore((s) => s.close);
  if (!request) return null;
  return (
    <UnsplitCashLegDialog
      key={request.cashTransactionId}
      cashTransactionId={request.cashTransactionId}
      onClose={close}
      onDone={request.onDone}
    />
  );
}
