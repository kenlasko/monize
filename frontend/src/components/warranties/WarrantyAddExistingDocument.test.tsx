import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@/test/render';
import type { WarrantyDocumentCandidate, WarrantyDocumentCandidatePage } from '@/types/attachment';
import { WarrantyAddExistingDocument } from './WarrantyAddExistingDocument';
import { DOCUMENT_CANDIDATES_PAGE_SIZE } from './useWarrantyDocumentCandidates';

const listWarrantyCandidates = vi.fn();
const copyToWarranty = vi.fn();

vi.mock('@/lib/attachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/attachments')>()),
  attachmentsApi: {
    listWarrantyCandidates: (...args: unknown[]) => listWarrantyCandidates(...args),
    copyToWarranty: (...args: unknown[]) => copyToWarranty(...args),
  },
}));

// The search is debounced in the app; here every keystroke is the search.
vi.mock('@/hooks/useDebouncedValue', () => ({
  useDebouncedValue: <T,>(value: T) => value,
}));

const receipt = (patch: Partial<WarrantyDocumentCandidate> = {}): WarrantyDocumentCandidate => ({
  id: 'receipt',
  transactionId: 'purchase',
  warrantyId: null,
  documentKind: 'other',
  filename: 'receipt.pdf',
  contentType: 'application/pdf',
  byteSize: 10,
  createdAt: '2026-01-01T00:00:00Z',
  originalAttachmentId: null,
  source: {
    kind: 'transaction',
    transactionId: 'purchase',
    date: '2026-01-01',
    payeeName: 'Hardware Store',
    description: null,
    amount: -129.99,
    currencyCode: 'CAD',
  },
  ...patch,
});

const manual = (): WarrantyDocumentCandidate => ({
  ...receipt({ id: 'manual', filename: 'manual.pdf', transactionId: null, warrantyId: 'other-warranty', documentKind: 'manual' }),
  source: { kind: 'warranty', warrantyId: 'other-warranty', name: 'Dishwasher', purchaseDate: '2025-06-01' },
});

const page = (data: WarrantyDocumentCandidate[], hasMore = false): WarrantyDocumentCandidatePage => ({ data, hasMore });

async function open() {
  const onAdded = vi.fn();
  const onClose = vi.fn();
  await act(async () => {
    render(<WarrantyAddExistingDocument warrantyId="this-warranty" onAdded={onAdded} onClose={onClose} />);
  });
  return { onAdded, onClose };
}

const row = (name: RegExp) => screen.getByRole('button', { name });

describe('WarrantyAddExistingDocument', () => {
  beforeEach(() => {
    listWarrantyCandidates.mockReset().mockResolvedValue(page([receipt(), manual()]));
    copyToWarranty.mockReset().mockResolvedValue({ id: 'copy' });
  });

  it('lists every document it can add at once, each naming where it is now', async () => {
    await open();
    expect(listWarrantyCandidates).toHaveBeenCalledWith('this-warranty', {
      offset: 0,
      limit: DOCUMENT_CANDIDATES_PAGE_SIZE,
    });
    expect(row(/receipt\.pdf/)).toHaveTextContent('Transaction: Hardware Store');
    expect(row(/manual\.pdf/)).toHaveTextContent('Warranty: Dishwasher');
    expect(screen.getByText('Choose a document from the list.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add Document' })).toBeDisabled();
  });

  it("keeps the chosen row marked and copies a transaction's file as a receipt by default", async () => {
    const { onAdded, onClose } = await open();
    fireEvent.click(row(/receipt\.pdf/));
    expect(row(/receipt\.pdf/)).toHaveAttribute('aria-pressed', 'true');
    expect(row(/manual\.pdf/)).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Selected: receipt.pdf')).toBeInTheDocument();
    expect(screen.getByLabelText('Document type on this warranty')).toHaveValue('receipt');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add Document' }));
    });
    expect(copyToWarranty).toHaveBeenCalledWith('this-warranty', 'receipt', 'receipt', expect.any(String));
    expect(onAdded).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("takes another warranty's document with its own type, and a transaction's as a receipt after it", async () => {
    await open();
    fireEvent.click(row(/manual\.pdf/));
    expect(screen.getByLabelText('Document type on this warranty')).toHaveValue('manual');
    fireEvent.click(row(/receipt\.pdf/));
    expect(screen.getByLabelText('Document type on this warranty')).toHaveValue('receipt');
  });

  // Issue 2840: a purchase's attachment can carry a type, set on a warranty
  // that links the purchase; the copy starts from it.
  it("takes a transaction's file with the type a linked warranty gave it", async () => {
    listWarrantyCandidates.mockResolvedValue(
      page([receipt({ id: 'typed', filename: 'guide.pdf', documentKind: 'manual' }), receipt()]),
    );
    await open();
    fireEvent.click(row(/guide\.pdf/));
    expect(screen.getByLabelText('Document type on this warranty')).toHaveValue('manual');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add Document' }));
    });
    expect(copyToWarranty).toHaveBeenCalledWith('this-warranty', 'typed', 'manual', expect.any(String));
  });

  it('names a transaction without a payee by its description, and one with neither as a transaction', async () => {
    listWarrantyCandidates.mockResolvedValue(
      page([
        receipt({
          id: 'a',
          filename: 'a.pdf',
          source: { kind: 'transaction', transactionId: 't', date: null, payeeName: null, description: 'New drill', amount: null, currencyCode: null },
        }),
        receipt({
          id: 'b',
          filename: 'b.pdf',
          source: { kind: 'transaction', transactionId: 't', date: null, payeeName: null, description: null, amount: null, currencyCode: null },
        }),
      ]),
    );
    await open();
    expect(row(/a\.pdf/)).toHaveTextContent('Transaction: New drill');
    expect(row(/b\.pdf/)).toHaveTextContent('A transaction');
  });

  it('appends the next page when asked, keeping the rows already shown', async () => {
    listWarrantyCandidates.mockResolvedValueOnce(page([receipt()], true)).mockResolvedValueOnce(page([manual()]));
    await open();
    expect(screen.queryByRole('button', { name: /manual\.pdf/ })).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Load More' }));
    });
    expect(listWarrantyCandidates).toHaveBeenLastCalledWith('this-warranty', {
      offset: 1,
      limit: DOCUMENT_CANDIDATES_PAGE_SIZE,
    });
    expect(row(/receipt\.pdf/)).toBeInTheDocument();
    expect(row(/manual\.pdf/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load More' })).not.toBeInTheDocument();
  });

  it('loads the next page by itself when the end of the list scrolls into view', async () => {
    const callbacks: IntersectionObserverCallback[] = [];
    const disconnect = vi.fn();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          callbacks.push(callback);
        }
        observe() {}
        disconnect() {
          disconnect();
        }
      },
    );
    try {
      listWarrantyCandidates.mockResolvedValueOnce(page([receipt()], true)).mockResolvedValueOnce(page([manual()]));
      await open();
      expect(callbacks).toHaveLength(1);
      await act(async () => {
        callbacks[0]([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
      });
      expect(listWarrantyCandidates).toHaveBeenLastCalledWith('this-warranty', {
        offset: 1,
        limit: DOCUMENT_CANDIDATES_PAGE_SIZE,
      });
      expect(row(/manual\.pdf/)).toBeInTheDocument();
      // The last page is in: nothing is left to watch for.
      expect(disconnect).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('searches from the first page, and says when nothing matches', async () => {
    await open();
    listWarrantyCandidates.mockResolvedValue(page([]));
    await act(async () => {
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' kettle ' } });
    });
    expect(listWarrantyCandidates).toHaveBeenLastCalledWith('this-warranty', {
      offset: 0,
      limit: DOCUMENT_CANDIDATES_PAGE_SIZE,
      q: 'kettle',
    });
    expect(screen.getByText('No documents match your search.')).toBeInTheDocument();
  });

  it('starts again from the first page when a search is cleared after paging', async () => {
    listWarrantyCandidates.mockImplementation((_id: string, params: { offset: number; q?: string }) =>
      Promise.resolve(
        params.q
          ? page([])
          : params.offset === 0
            ? page([receipt()], true)
            : page([manual()]),
      ),
    );
    await open();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Load More' }));
    });
    await act(async () => {
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'abc' } });
    });
    await act(async () => {
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    });
    expect(listWarrantyCandidates).toHaveBeenLastCalledWith('this-warranty', {
      offset: 0,
      limit: DOCUMENT_CANDIDATES_PAGE_SIZE,
    });
    // Only the first page: the two pages loaded before the search are not
    // drawn again and then cut down.
    expect(screen.queryByRole('button', { name: /manual\.pdf/ })).not.toBeInTheDocument();
    // The newest documents are back, and the next page can be asked for again.
    expect(row(/receipt\.pdf/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Load More' })).toBeEnabled();
  });

  it('says there is nothing to add when the reader has no other documents', async () => {
    listWarrantyCandidates.mockResolvedValue(page([]));
    await open();
    expect(screen.getByText('You have no other documents to add.')).toBeInTheDocument();
  });

  it('shows a failed read as an error with a retry, never as no documents', async () => {
    listWarrantyCandidates.mockRejectedValueOnce(new Error('offline'));
    await open();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the documents');
    expect(screen.queryByText('You have no other documents to add.')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(row(/receipt\.pdf/)).toBeInTheDocument();
  });

  it('shows a retry as loading while it is in flight, never as the old error or as no documents', async () => {
    let answer: (value: WarrantyDocumentCandidatePage) => void = () => {};
    listWarrantyCandidates
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await open();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.queryByText('You have no other documents to add.')).not.toBeInTheDocument();
    expect(screen.getByText('Loading documents...')).toBeInTheDocument();
    await act(async () => {
      answer(page([receipt()]));
    });
    expect(row(/receipt\.pdf/)).toBeInTheDocument();
  });

  it('keeps the rows it has when a later page fails, and retries that page', async () => {
    listWarrantyCandidates
      .mockResolvedValueOnce(page([receipt()], true))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(page([manual()]));
    await open();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Load More' }));
    });
    expect(row(/receipt\.pdf/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the documents');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(listWarrantyCandidates).toHaveBeenLastCalledWith('this-warranty', {
      offset: 1,
      limit: DOCUMENT_CANDIDATES_PAGE_SIZE,
    });
    expect(row(/manual\.pdf/)).toBeInTheDocument();
  });

  it('sends a new request id once the choice changes, the same one on a plain retry', async () => {
    copyToWarranty.mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(new Error('timeout'));
    await open();
    const submit = async () =>
      act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Add Document' }));
      });
    fireEvent.click(row(/receipt\.pdf/));
    await submit();
    await submit();
    fireEvent.click(row(/manual\.pdf/));
    await submit();
    const ids = copyToWarranty.mock.calls.map((call) => call[3]);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[1]);
  });

  it("shows the server's refusal and stays open", async () => {
    copyToWarranty.mockRejectedValue({ response: { data: { message: 'This document is already on this warranty' } } });
    const { onAdded, onClose } = await open();
    fireEvent.click(row(/receipt\.pdf/));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add Document' }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/already on this warranty|Failed to add the document/);
    expect(onAdded).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
