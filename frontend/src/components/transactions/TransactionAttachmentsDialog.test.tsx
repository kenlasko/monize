import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from '@/test/render';
import type { Attachment } from '@/types/attachment';
import { TransactionAttachmentsDialog } from './TransactionAttachmentsDialog';

const mockList = vi.hoisted(() => vi.fn());
const mockFetchBytes = vi.hoisted(() => vi.fn());
vi.mock('@/lib/attachments', async (orig) => ({
  ...(await orig<typeof import('@/lib/attachments')>()),
  attachmentsApi: { list: mockList, fetchBytes: mockFetchBytes },
}));

const file = (id: string, filename: string): Attachment =>
  ({ id, filename, contentType: 'image/png', byteSize: 10, originalAttachmentId: null }) as unknown as Attachment;

const receipt = file('a1', 'receipt.png');
const invoice = file('a2', 'invoice.png');

async function open(attachmentCount: number) {
  const onClose = vi.fn();
  await act(async () => {
    render(<TransactionAttachmentsDialog transaction={{ id: 'tx-1', attachmentCount }} onClose={onClose} />);
  });
  return { onClose };
}

describe('TransactionAttachmentsDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    URL.createObjectURL = () => 'blob:preview';
    URL.revokeObjectURL = () => {};
    mockFetchBytes.mockResolvedValue({ bytes: new ArrayBuffer(1), contentType: 'image/png' });
  });

  afterEach(() => {
    // @ts-expect-error jsdom has no createObjectURL; restore its absence.
    delete URL.createObjectURL;
    // @ts-expect-error same
    delete URL.revokeObjectURL;
  });

  it('previews a single file straight away', async () => {
    mockList.mockResolvedValue([receipt]);
    const { onClose } = await open(1);
    expect(mockList).toHaveBeenCalledExactlyOnceWith({ transactionId: 'tx-1' });
    const preview = screen.getByRole('dialog', { name: 'receipt.png' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(within(preview).getByRole('link', { name: 'Download' })).toBeInTheDocument();
    fireEvent.click(within(preview).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps one window, and one history entry, from loading to the preview', async () => {
    const pushState = vi.spyOn(window.history, 'pushState');
    let resolve!: (items: Attachment[]) => void;
    mockList.mockReturnValue(new Promise<Attachment[]>((done) => { resolve = done; }));
    await open(1);
    const loading = screen.getByRole('dialog', { name: 'Attachments' });
    expect(within(loading).getByRole('status')).toBeInTheDocument();
    await act(async () => resolve([receipt]));
    expect(screen.getByRole('dialog', { name: 'receipt.png' })).toBe(loading);
    expect(pushState).toHaveBeenCalledTimes(1);
    pushState.mockRestore();
  });

  it('lists several, and returns to the list from a preview', async () => {
    mockList.mockResolvedValue([receipt, invoice]);
    const { onClose } = await open(2);
    const list = screen.getByRole('dialog', { name: 'Attachments' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    await act(async () => {
      fireEvent.click(within(list).getByRole('button', { name: 'Preview invoice.png' }));
    });
    const preview = screen.getByRole('dialog', { name: 'invoice.png' });
    fireEvent.click(within(preview).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'invoice.png' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Attachments' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('lists what there is when the row counted one and more have been added', async () => {
    mockList.mockResolvedValue([receipt, invoice]);
    await open(1);
    const list = screen.getByRole('dialog', { name: 'Attachments' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
  });

  it.each([1, 2])('says a list that failed to load did, and retries (count %i)', async (count) => {
    mockList.mockRejectedValueOnce(new Error('offline'));
    await open(count);
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to load attachments');
    expect(screen.queryByText('No attachments yet')).not.toBeInTheDocument();
    mockList.mockResolvedValue([receipt]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getAllByText('receipt.png').length).toBeGreaterThan(0);
  });
});
