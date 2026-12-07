import { create } from 'zustand';
import { getSplitCashLegIds } from '@/lib/errors';

/** A refused write's split cash sides, and what its surface reloads once they are un-split. */
export interface UnsplitCashLegRequest {
  /** The cash sides still to un-split, the one the dialog shows first. */
  cashTransactionIds: string[];
  /** How many the refusal named, for the dialog's "1 of 2". */
  total: number;
  /** The refusal itself: shown as its toast when the dialog cannot be loaded. */
  error: unknown;
  /** Whether any of them has been un-split, so a later Cancel still reloads. */
  committed: boolean;
  onDone?: () => void;
}

/**
 * The un-split offer one dialog in the shell answers (`UnsplitCashLegHost`).
 * Every surface that writes an investment transaction can meet the refusal,
 * so the offer travels here rather than as a dialog in each of them. Never
 * persisted: it holds ids for as long as the dialog is open.
 */
interface UnsplitCashLegState {
  request: UnsplitCashLegRequest | null;
  offer: (request: Pick<UnsplitCashLegRequest, 'cashTransactionIds' | 'error' | 'onDone'>) => void;
  /** One was un-split: show the next, or, after the last, reload the surface and close. */
  committed: () => void;
  /** Cancel, or the dialog could not load: close, reloading the surface if anything changed. */
  close: () => void;
}

export const useUnsplitCashLegStore = create<UnsplitCashLegState>((set, get) => ({
  request: null,
  offer: (request) =>
    set({
      request: { ...request, total: request.cashTransactionIds.length, committed: false },
    }),
  committed: () => {
    const request = get().request;
    if (!request) return;
    const rest = request.cashTransactionIds.slice(1);
    if (rest.length > 0) {
      set({ request: { ...request, cashTransactionIds: rest, committed: true } });
      return;
    }
    set({ request: null });
    request.onDone?.();
  },
  close: () => {
    const request = get().request;
    set({ request: null });
    if (request?.committed) request.onDone?.();
  },
}));

/**
 * Answer a refusal of a trade's write whose cash side is split
 * (INVESTMENT_CASH_LEG_SPLIT) by offering to un-split every cash side it
 * names. Returns true when it did, so the caller shows the dialog instead of
 * its own error toast (the host shows that toast itself if the dialog cannot
 * load); false for any other failure.
 */
export function offerUnsplitForRefusal(error: unknown, onDone?: () => void): boolean {
  const cashTransactionIds = getSplitCashLegIds(error);
  if (cashTransactionIds.length === 0) return false;
  useUnsplitCashLegStore.getState().offer({ cashTransactionIds, error, onDone });
  return true;
}
