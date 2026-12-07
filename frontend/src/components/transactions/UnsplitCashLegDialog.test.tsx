import { describe, it, expect, vi, beforeEach } from 'vitest';
import toast from 'react-hot-toast';
import { AxiosError, AxiosHeaders } from 'axios';
import { render, screen, fireEvent, act } from '@/test/render';
import { UnsplitCashLegDialog } from './UnsplitCashLegDialog';
import { UnsplitCashLegHost } from './UnsplitCashLegHost';
import { offerUnsplitForRefusal, useUnsplitCashLegStore } from '@/store/unsplitCashLegStore';
import type { UnsplitCashLegPreview } from '@/types/transaction';

const txApi = vi.hoisted(() => ({ previewUnsplitCashLeg: vi.fn(), unsplitCashLeg: vi.fn() }));
vi.mock('@/lib/transactions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/transactions')>()),
  transactionsApi: txApi,
}));

const preview: UnsplitCashLegPreview = {
  transactionId: 'leg-1',
  accountName: 'Brokerage Cash',
  amount: -1000,
  currencyCode: 'USD',
  transactionDate: '2026-02-01',
  payeeName: 'Broker',
  isReconciled: false,
  revision: 'R1',
  lines: [
    { splitId: 's1', categoryName: 'Fees', isTransfer: false, transferAccountName: null, transferLegReconciled: false, amount: -10, memo: null },
    { splitId: 's2', categoryName: null, isTransfer: true, transferAccountName: 'Checking', transferLegReconciled: false, amount: -990, memo: 'funding' },
  ],
};

const refusal = (cashTransactionId: string) => ({
  response: { status: 400, data: { errorCode: 'INVESTMENT_CASH_LEG_SPLIT', cashTransactionId } },
});

async function renderDialog(props: { onClose?: () => void; onDone?: () => void } = {}) {
  await act(async () => {
    render(
      <UnsplitCashLegDialog
        cashTransactionId="leg-1"
        onClose={props.onClose ?? vi.fn()}
        onDone={props.onDone}
      />,
    );
  });
  await act(async () => {});
}

describe('UnsplitCashLegDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    txApi.previewUnsplitCashLeg.mockResolvedValue(preview);
    txApi.unsplitCashLeg.mockResolvedValue({ id: 'leg-1' });
  });

  it('lists the lines the un-split removes, the account each transfer line takes with it and the amount that stays', async () => {
    await renderDialog();
    expect(txApi.previewUnsplitCashLeg).toHaveBeenCalledWith('leg-1');
    expect(screen.getByText('Un-split Cash Transaction')).toBeInTheDocument();
    expect(screen.getByText('Brokerage Cash')).toBeInTheDocument();
    expect(screen.getByText(/\$1,000\.00 \(unchanged\)/)).toBeInTheDocument();
    expect(screen.getByText('Fees: -$10.00')).toBeInTheDocument();
    expect(screen.getByText('Transfer with Checking: -$990.00 (funding)')).toBeInTheDocument();
    expect(
      screen.getByText("A transfer line's transaction in the other account is deleted with it."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/reconciled/)).not.toBeInTheDocument();
  });

  it('commits through POST and tells the host it is done', async () => {
    const onClose = vi.fn();
    const onDone = vi.fn();
    await renderDialog({ onClose, onDone });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Un-split' }));
    });
    // The commit carries the revision the shown lines were read at.
    expect(txApi.unsplitCashLeg).toHaveBeenCalledWith('leg-1', 'R1');
    expect(toast.success).toHaveBeenCalled();
    // The host decides what follows (the next cash side, or close and reload);
    // a commit is not a Cancel.
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps the dialog open and says why when the commit is refused', async () => {
    const onClose = vi.fn();
    const onDone = vi.fn();
    txApi.unsplitCashLeg.mockRejectedValue({
      response: { status: 400, data: { message: 'This transaction is reconciled' } },
    });
    await renderDialog({ onClose, onDone });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Un-split' }));
    });
    expect(toast.error).toHaveBeenCalledWith('This transaction is reconciled');
    expect(onDone).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('reads the lines again when the row changed after they were shown, and commits only on a second confirm', async () => {
    const onClose = vi.fn();
    const onDone = vi.fn();
    const changed = new AxiosError('Conflict', '409', undefined, undefined, {
      status: 409,
      data: { message: 'This transaction changed after the confirmation card was built' },
      statusText: 'Conflict',
      headers: {},
      config: { headers: new AxiosHeaders() },
    });
    const reread: UnsplitCashLegPreview = {
      ...preview,
      revision: 'R2',
      lines: [...preview.lines, { splitId: 's3', categoryName: 'Interest', isTransfer: false, transferAccountName: null, transferLegReconciled: false, amount: 5, memo: null }],
    };
    txApi.unsplitCashLeg.mockRejectedValueOnce(changed);
    await renderDialog({ onClose, onDone });
    txApi.previewUnsplitCashLeg.mockResolvedValue(reread);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Un-split' }));
    });
    await act(async () => {});

    // Nothing was removed and nothing is toasted as a failure: the lines as
    // they are now are shown, with why the person is asked again.
    expect(toast.error).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(txApi.previewUnsplitCashLeg).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status')).toHaveTextContent('changed after its lines were shown');
    expect(screen.getByText('Interest: $5.00')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Un-split' }));
    });
    expect(txApi.unsplitCashLeg).toHaveBeenLastCalledWith('leg-1', 'R2');
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('shows a failed preview as a failure with no Un-split button, never as an empty list', async () => {
    txApi.previewUnsplitCashLeg.mockRejectedValue({
      response: { status: 400, data: { message: 'This transaction has no split lines to remove.' } },
    });
    await renderDialog();
    expect(screen.getByRole('alert')).toHaveTextContent('This transaction has no split lines to remove.');
    expect(screen.queryByRole('button', { name: 'Un-split' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('lists a transfer line whose account cannot be read as a transfer, and warns its transaction goes too', async () => {
    txApi.previewUnsplitCashLeg.mockResolvedValue({
      ...preview,
      lines: [
        { splitId: 's1', categoryName: null, isTransfer: true, transferAccountName: null, transferLegReconciled: false, amount: -1000, memo: null },
      ],
    });
    await renderDialog();
    // Never "Uncategorized": the commit deletes that line's transaction in the
    // other account whether or not its name was readable.
    expect(screen.getByText('Transfer with another account: -$1,000.00')).toBeInTheDocument();
    expect(screen.queryByText(/Uncategorized/)).not.toBeInTheDocument();
    expect(
      screen.getByText("A transfer line's transaction in the other account is deleted with it."),
    ).toBeInTheDocument();
  });

  it("warns, by account, that a transfer line's reconciled transaction elsewhere is deleted", async () => {
    txApi.previewUnsplitCashLeg.mockResolvedValue({
      ...preview,
      lines: [
        preview.lines[0],
        { ...preview.lines[1], transferLegReconciled: true },
      ],
    });
    await renderDialog();
    expect(
      screen.getByText(
        'The transaction in Checking that goes with a transfer line is reconciled. Deleting it changes a completed reconciliation there.',
      ),
    ).toBeInTheDocument();
    // The cash side itself is not reconciled, so its own note stays away.
    expect(screen.queryByText(/This transaction is reconciled/)).not.toBeInTheDocument();
  });

  it('warns that a reconciled transaction changes a completed reconciliation', async () => {
    txApi.previewUnsplitCashLeg.mockResolvedValue({ ...preview, isReconciled: true });
    await renderDialog();
    expect(screen.getByText(/changes a completed reconciliation/)).toBeInTheDocument();
  });
});

describe('offerUnsplitForRefusal and the shell host', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    txApi.previewUnsplitCashLeg.mockResolvedValue(preview);
    act(() => useUnsplitCashLegStore.getState().close());
  });

  it('ignores any other failure, so the caller shows its own toast', () => {
    expect(offerUnsplitForRefusal({ response: { status: 400, data: { errorCode: 'OTHER' } } })).toBe(false);
    expect(offerUnsplitForRefusal(new Error('boom'))).toBe(false);
    expect(useUnsplitCashLegStore.getState().request).toBeNull();
  });

  it('opens the dialog on the row the refusal names, and the host closes it on Cancel', async () => {
    await act(async () => {
      render(<UnsplitCashLegHost />);
    });
    expect(screen.queryByText('Un-split Cash Transaction')).not.toBeInTheDocument();

    const onDone = vi.fn();
    let offered = false;
    await act(async () => {
      offered = offerUnsplitForRefusal(refusal('leg-1'), onDone);
    });
    expect(offered).toBe(true);
    expect(useUnsplitCashLegStore.getState().request).toMatchObject({
      cashTransactionIds: ['leg-1'],
      total: 1,
      committed: false,
      onDone,
    });
    expect(await screen.findByText('Fees: -$10.00')).toBeInTheDocument();
    expect(txApi.previewUnsplitCashLeg).toHaveBeenCalledWith('leg-1');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect(useUnsplitCashLegStore.getState().request).toBeNull();
    expect(screen.queryByText('Un-split Cash Transaction')).not.toBeInTheDocument();
    // Nothing was un-split, so the surface has nothing to reload.
    expect(onDone).not.toHaveBeenCalled();
  });

  const twoLegRefusal = () => ({
    response: {
      status: 400,
      data: {
        errorCode: 'INVESTMENT_CASH_LEG_SPLIT',
        cashTransactionId: 'leg-1',
        cashTransactionIds: ['leg-1', 'leg-2'],
      },
    },
  });

  it('un-splits every cash side one refusal names, one after another, then reloads the surface once', async () => {
    txApi.previewUnsplitCashLeg.mockImplementation(async (id: string) => ({
      ...preview,
      transactionId: id,
      accountName: id === 'leg-1' ? 'Brokerage Cash' : 'Other Brokerage',
    }));
    txApi.unsplitCashLeg.mockResolvedValue({ id: 'x' });
    await act(async () => {
      render(<UnsplitCashLegHost />);
    });
    const onDone = vi.fn();
    await act(async () => {
      offerUnsplitForRefusal(twoLegRefusal(), onDone);
    });

    expect(await screen.findByText('Cash transaction 1 of 2')).toBeInTheDocument();
    expect(screen.getByText('Brokerage Cash')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Un-split' }));
    });
    // The first is done, but the change would still be refused on the second:
    // no "make your change again" yet, and the surface is not reloaded yet.
    expect(txApi.unsplitCashLeg).toHaveBeenLastCalledWith('leg-1', 'R1');
    expect(toast.success).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();

    expect(await screen.findByText('Cash transaction 2 of 2')).toBeInTheDocument();
    expect(screen.getByText('Other Brokerage')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Un-split' }));
    });
    expect(txApi.unsplitCashLeg).toHaveBeenLastCalledWith('leg-2', 'R1');
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(useUnsplitCashLegStore.getState().request).toBeNull();
  });

  it('still reloads the surface when Cancel follows an un-split of the first', async () => {
    txApi.unsplitCashLeg.mockResolvedValue({ id: 'x' });
    await act(async () => {
      render(<UnsplitCashLegHost />);
    });
    const onDone = vi.fn();
    await act(async () => {
      offerUnsplitForRefusal(twoLegRefusal(), onDone);
    });
    await screen.findByText('Cash transaction 1 of 2');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Un-split' }));
    });
    await screen.findByText('Cash transaction 2 of 2');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect(useUnsplitCashLegStore.getState().request).toBeNull();
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
