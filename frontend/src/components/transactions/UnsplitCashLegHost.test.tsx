import { describe, it, expect, vi, beforeEach } from 'vitest';
import toast from 'react-hot-toast';
import { render, act } from '@/test/render';
import { UnsplitCashLegHost } from './UnsplitCashLegHost';
import { offerUnsplitForRefusal, useUnsplitCashLegStore } from '@/store/unsplitCashLegStore';

// The dialog's chunk cannot be fetched: a stale tab after a deploy, or a lost
// connection. Its import rejects, as a failed dynamic chunk does.
vi.mock('./UnsplitCashLegDialog', () => {
  throw new Error('Loading chunk failed');
});

describe('UnsplitCashLegHost when the dialog cannot load', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    act(() => useUnsplitCashLegStore.getState().close());
  });

  it('shows the refusal the surface handed over, as its toast, and closes the offer', async () => {
    await act(async () => {
      render(<UnsplitCashLegHost />);
    });
    const onDone = vi.fn();
    let offered = false;
    await act(async () => {
      offered = offerUnsplitForRefusal(
        {
          response: {
            status: 400,
            data: {
              errorCode: 'INVESTMENT_CASH_LEG_SPLIT',
              cashTransactionId: 'leg-1',
              message: 'The cash side of this investment transaction is split into lines.',
            },
          },
        },
        onDone,
      );
    });
    // The surface showed nothing itself because the offer was taken.
    expect(offered).toBe(true);
    await vi.waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'The cash side of this investment transaction is split into lines.',
      ),
    );
    expect(useUnsplitCashLegStore.getState().request).toBeNull();
    // Nothing was un-split, so nothing reloads.
    expect(onDone).not.toHaveBeenCalled();
  });
});
