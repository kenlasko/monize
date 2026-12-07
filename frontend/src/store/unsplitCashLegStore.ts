import { create } from 'zustand';
import { getSplitCashLegId } from '@/lib/errors';

/** A refused write's split cash side, and what its surface reloads once it is un-split. */
export interface UnsplitCashLegRequest {
  cashTransactionId: string;
  onDone?: () => void;
}

/**
 * The un-split offer one dialog in the shell answers (`UnsplitCashLegHost`).
 * Every surface that writes an investment transaction can meet the refusal,
 * so the offer travels here rather than as a dialog in each of them. Never
 * persisted: it holds an id for as long as the dialog is open.
 */
interface UnsplitCashLegState {
  request: UnsplitCashLegRequest | null;
  offer: (request: UnsplitCashLegRequest) => void;
  close: () => void;
}

export const useUnsplitCashLegStore = create<UnsplitCashLegState>((set) => ({
  request: null,
  offer: (request) => set({ request }),
  close: () => set({ request: null }),
}));

/**
 * Answer a refusal of a trade's write whose cash side is split
 * (INVESTMENT_CASH_LEG_SPLIT) by offering to un-split it. Returns true when it
 * did, so the caller shows the dialog instead of its own error toast; false
 * for any other failure.
 */
export function offerUnsplitForRefusal(error: unknown, onDone?: () => void): boolean {
  const cashTransactionId = getSplitCashLegId(error);
  if (!cashTransactionId) return false;
  useUnsplitCashLegStore.getState().offer({ cashTransactionId, onDone });
  return true;
}
