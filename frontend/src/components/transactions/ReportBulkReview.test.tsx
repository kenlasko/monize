import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AxiosError } from 'axios';
import toast from 'react-hot-toast';
import { act, fireEvent, render, screen, waitFor } from '@/test/render';
import { transactionsApi } from '@/lib/transactions';
import { TransactionStatus, type BulkUpdateData } from '@/types/transaction';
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
  it('re-reads after a refused confirmation and confirms with the fresh digest', async () => {
    const fresh = { ...first, digest: 'fresh', partial: [{ ...first.partial[0], amount: '-4',
      lines: [first.partial[0].lines[0], { ...first.partial[0].lines[1], amount: '-9' }] }] };
    read.mockResolvedValueOnce(first).mockResolvedValueOnce(fresh);
    const onConfirm = vi.fn()
      .mockRejectedValueOnce(new Error('These transactions changed while the update was running. Reload and try again.'))
      .mockResolvedValueOnce(undefined);
    const data: BulkUpdateData = { mode: 'filter', reportCategoryScope: { reportSide: 'income' } };
    render(<ReportBulkReview action="delete" initialData={data} onConfirm={onConfirm} onClose={vi.fn()} />);
    await screen.findByText(/Hidden in this report.*purchase/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete' })); });
    expect(onConfirm).toHaveBeenLastCalledWith({ ...data, previewDigest: 'first' });
    expect(screen.getByRole('alert')).toHaveTextContent('changed while the update was running');
    expect(screen.queryByText(/Hidden in this report/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Hidden in this report.*9/)).toBeVisible();
    expect(screen.getByText(/Total Amount.*4.*EUR/)).toBeVisible();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete' })); });
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(onConfirm).toHaveBeenLastCalledWith({ ...data, previewDigest: 'fresh' });
  });
  it('closes on a client timeout and says the write may still finish, offering no retry (issue #3067)', async () => {
    read.mockResolvedValueOnce(first);
    const onConfirm = vi.fn().mockRejectedValueOnce(new AxiosError('timeout of 120000ms exceeded', 'ECONNABORTED'));
    const onClose = vi.fn();
    const data: BulkUpdateData = { mode: 'filter', reportCategoryScope: { reportSide: 'income' } };
    render(<ReportBulkReview action="delete" initialData={data} onConfirm={onConfirm} onClose={onClose} />);
    await screen.findByText(/Hidden in this report.*purchase/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete' })); });
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('it may still finish'), { duration: 8000 });
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(onConfirm).toHaveBeenCalledOnce();
  });
  it('names the whole-transaction fields of a combined edit and keeps the category to matching lines', async () => {
    read.mockResolvedValueOnce({ ...first, count: 1 });
    const data: BulkUpdateData = { mode: 'filter', reportCategoryScope: { reportSide: 'income' },
      categoryId: 'salary', status: TransactionStatus.CLEARED, description: 'Refund' };
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    render(<ReportBulkReview action="update" initialData={data} onConfirm={onConfirm} onClose={vi.fn()} />);
    expect(await screen.findByText(
      'Applies to the entire transaction, including hidden lines: Description, Status (Cleared).',
    )).toBeVisible();
    expect(screen.getByText('The category changes only on matching lines.')).toBeVisible();
    expect(read).toHaveBeenCalledWith('update', data);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Update 1/ })); });
    expect(onConfirm).toHaveBeenCalledWith({ ...data, previewDigest: 'first' });
  });
  it('keeps the tags to matching lines, never listing them as a whole-transaction field (issue #3031)', async () => {
    read.mockResolvedValueOnce({ ...first, count: 1 });
    const data: BulkUpdateData = { mode: 'filter', reportCategoryScope: { reportSide: 'income' }, tagIds: ['trip'] };
    render(<ReportBulkReview action="update" initialData={data} onConfirm={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByText('The tags change only on matching lines.')).toBeVisible();
    expect(screen.queryByText(/Applies to the entire transaction/)).not.toBeInTheDocument();
  });
  it('names the other whole-transaction fields beside tags on matching lines', async () => {
    read.mockResolvedValueOnce({ ...first, count: 1 });
    const data: BulkUpdateData = { mode: 'filter', reportCategoryScope: { reportSide: 'income' },
      tagIds: ['trip'], description: 'Refund' };
    render(<ReportBulkReview action="update" initialData={data} onConfirm={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByText('Applies to the entire transaction, including hidden lines: Description.')).toBeVisible();
    expect(screen.getByText('The tags change only on matching lines.')).toBeVisible();
  });
});
