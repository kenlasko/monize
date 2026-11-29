import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@/test/render';
import { transactionsApi } from '@/lib/transactions';
import type { BulkUpdateData } from '@/types/transaction';
import { ReportBulkReview } from './ReportBulkReview';

vi.mock('@/lib/transactions', () => ({ transactionsApi: { previewReportBulk: vi.fn() } }));
const read = vi.mocked(transactionsApi.previewReportBulk);
const first = { count: 2, digest: 'first', partial: [{
  id: 'split', account: 'Checking', payee: 'Cafe', date: '2026-11-02', amount: '-3', currency: 'EUR',
  lines: [{ id: 'one', amount: '5', label: null, memo: 'receipt', matches: true },
    { id: 'two', amount: '-8', label: null, memo: 'purchase', matches: false }],
}] };
beforeEach(() => read.mockReset());

describe('reviewing whole transactions from a report', () => {
  it.each(['ids', 'filter'] as const)('re-reads after excluding a split (%s)', async mode => {
    const data: BulkUpdateData = { mode, reportCategoryScope: { reportSide: 'income' },
      ...(mode === 'ids' ? { transactionIds: ['split', 'other'] } : { excludedIds: ['earlier'] }) };
    read.mockResolvedValueOnce(first).mockResolvedValueOnce({ count: 1, digest: 'second', partial: [] });
    const onConfirm = vi.fn();
    render(<ReportBulkReview action="delete" initialData={data} onConfirm={onConfirm} onClose={vi.fn()} />);
    expect(await screen.findByText(/Hidden in this report.*purchase/)).toBeVisible();
    expect(screen.getByText(/In this report.*receipt/)).toBeVisible();
    expect(screen.getByText(/Total Amount.*3.*EUR/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Exclude transaction' }));
    const reduced = mode === 'ids' ? { ...data, transactionIds: ['other'] } : { ...data, excludedIds: ['earlier', 'split'] };
    expect(await screen.findByText('1 transaction selected')).toBeVisible();
    expect(read).toHaveBeenLastCalledWith('delete', reduced);
    expect(onConfirm).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete' })); });
    expect(onConfirm).toHaveBeenCalledWith({ ...reduced, previewDigest: 'second' });
  });
  it('can cancel after a failed preview and retry without applying changes', async () => {
    read.mockRejectedValueOnce(new Error('preview unavailable')).mockResolvedValueOnce(first);
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    render(<ReportBulkReview action="delete" initialData={{ mode:'ids', transactionIds:['split'] }} onConfirm={onConfirm} onClose={onClose} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('preview unavailable');
    expect(screen.getByRole('button', { name:'Delete' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name:'Try again' }));
    await waitFor(() => expect(screen.getByRole('button', { name:'Delete' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name:'Cancel' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
