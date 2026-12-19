import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@/test/render';
import toast from 'react-hot-toast';
import { useRouter } from 'next/navigation';
import { usePreferencesStore } from '@/store/preferencesStore';
import DocumentsSettingsPage from './page';
import type {
  DocumentLibraryItem,
  DocumentLibraryPage,
  DocumentLibrarySummary,
  DocumentParent,
} from '@/types/document-library';

vi.mock('@/components/auth/ProtectedRoute', () => ({
  ProtectedRoute: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const mockList = vi.fn();
const mockSummary = vi.fn();
vi.mock('@/lib/document-library', () => ({
  documentLibraryApi: {
    list: (...args: unknown[]) => mockList(...args),
    summary: (...args: unknown[]) => mockSummary(...args),
  },
}));

const mockDelete = vi.fn();
vi.mock('@/lib/attachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/attachments')>()),
  attachmentsApi: { delete: (...args: unknown[]) => mockDelete(...args) },
}));

const mockGetTransaction = vi.fn();
vi.mock('@/lib/transactions', () => ({
  transactionsApi: { getById: (...args: unknown[]) => mockGetTransaction(...args) },
}));

vi.mock('@/components/transactions/AttachmentPreviewDialog', () => ({
  AttachmentPreviewDialog: ({
    isOpen,
    target,
  }: {
    isOpen: boolean;
    target: { kind: string; attachment?: { id: string; filename: string } } | null;
  }) =>
    isOpen && target?.attachment ? (
      <div data-testid="preview">{`${target.attachment.id}:${target.attachment.filename}`}</div>
    ) : null,
}));

vi.mock('@/components/transactions/TransactionForm', () => ({
  TransactionForm: ({
    transaction,
    onSuccess,
  }: {
    transaction: { id: string };
    onSuccess: () => void;
  }) => (
    <div data-testid="transaction-form">
      {transaction.id}
      <button type="button" onClick={onSuccess}>
        save-form
      </button>
    </div>
  ),
}));

vi.mock('@/components/settings/documents/DocumentsDonut', () => ({
  default: () => <div data-testid="donut" />,
}));

vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

function item(
  id: string,
  parent: DocumentParent,
  overrides: Partial<DocumentLibraryItem> = {},
): DocumentLibraryItem {
  return {
    id,
    filename: `${id}.pdf`,
    contentType: 'application/pdf',
    byteSize: 2048,
    originalAttachmentId: null,
    originalByteSize: null,
    documentKind: 'other',
    createdAt: '2026-03-04T10:00:00.000Z',
    location: { provider: 'local', path: `/data/${id}`, pathKind: 'container', pathWithheld: false },
    parent,
    ...overrides,
  };
}

const txParent: DocumentParent = {
  kind: 'transaction',
  id: 'tx-1',
  date: '2026-02-03',
  payeeName: 'Hardware Hut',
  amount: -42.5,
  currencyCode: 'CAD',
  accountId: 'acc-1',
  accountName: 'Chequing',
  linkedInvestmentTransactionId: null,
};

function pageOf(
  data: DocumentLibraryItem[],
  pagination: Partial<DocumentLibraryPage['pagination']> = {},
): DocumentLibraryPage {
  return {
    data,
    pagination: {
      page: 1,
      limit: 25,
      total: data.length,
      totalPages: data.length ? 1 : 0,
      hasMore: false,
      ...pagination,
    },
  };
}

const summary: DocumentLibrarySummary = {
  totalItems: 3,
  totalBytes: 10240,
  scanOriginals: { count: 1, bytes: 4096 },
  byContentType: [
    { contentType: 'application/pdf', count: 2, bytes: 4096 },
    { contentType: 'image/png', count: 1, bytes: 1024 },
    { contentType: 'image/jpeg', count: 1, bytes: 1024 },
  ],
  byParentKind: [
    { kind: 'transaction', count: 2, bytes: 6144 },
    { kind: 'warranty', count: 1, bytes: 2048 },
  ],
  byStorageProvider: [
    { provider: 'local', count: 3, bytes: 8192 },
    { provider: 'database', count: 1, bytes: 2048 },
  ],
  activeStorageProvider: 's3',
  largest: { id: 'big', filename: 'big.pdf', byteSize: 5000 },
};

/** The row's overflow menu holds the actions past the third. */
async function chooseFromMore(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
  await act(async () => {
    fireEvent.click(await screen.findByRole('menuitem', { name }));
  });
}

async function renderPage() {
  await act(async () => {
    render(<DocumentsSettingsPage />);
  });
}

describe('Documents settings page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usePreferencesStore.setState({ preferences: null, isLoaded: false } as never);
    mockSummary.mockResolvedValue(summary);
    mockList.mockResolvedValue(pageOf([item('doc-1', txParent)]));
  });
  afterEach(() => vi.useRealTimers());

  it('links back to Settings under a titled header', async () => {
    await renderPage();
    expect(screen.getByRole('heading', { name: 'Documents', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Back to Settings/ })).toHaveAttribute(
      'href',
      '/settings',
    );
  });

  it('asks for the first page, newest first, with no filters', async () => {
    await renderPage();
    expect(mockList).toHaveBeenCalledWith({
      page: 1,
      limit: 25,
      sort: 'createdAt',
      order: 'desc',
    });
  });

  it('shows a skeleton while loading', async () => {
    mockList.mockReturnValue(new Promise(() => {}));
    await renderPage();
    expect(screen.queryByRole('columnheader', { name: /Filename/ })).not.toBeInTheDocument();
    expect(screen.queryByText('No documents yet')).not.toBeInTheDocument();
    expect(screen.queryByText(/could not be loaded/)).not.toBeInTheDocument();
  });

  it('renders an error state, not an empty table, when the list fails', async () => {
    mockList.mockRejectedValue(new Error('boom'));
    await renderPage();
    expect(screen.getByRole('alert')).toHaveTextContent('Your documents could not be loaded');
    expect(screen.queryByText('No documents yet')).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('retries a failed list', async () => {
    mockList.mockRejectedValueOnce(new Error('boom'));
    await renderPage();
    await act(async () => {
      fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Try again' }));
    });
    expect(await screen.findByText('doc-1.pdf')).toBeInTheDocument();
  });

  it('renders the empty state for an empty library', async () => {
    mockList.mockResolvedValue(pageOf([]));
    await renderPage();
    expect(screen.getByText('No documents yet')).toBeInTheDocument();
  });

  it('says the filters match nothing when filtered', async () => {
    await renderPage();
    mockList.mockResolvedValue(pageOf([]));
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Attached to'), { target: { value: 'warranty' } });
    });
    expect(await screen.findByText('No documents match')).toBeInTheDocument();
  });

  it('renders the row: filename, path kind and path, size, attached-to labels', async () => {
    await renderPage();
    const row = screen.getByText('doc-1.pdf').closest('tr') as HTMLElement;
    expect(within(row).getByText('Container path')).toBeInTheDocument();
    expect(within(row).getByText('/data/doc-1')).toHaveAttribute('title', '/data/doc-1');
    expect(within(row).getByText('Transaction')).toBeInTheDocument();
    expect(within(row).getByText('Hardware Hut')).toBeInTheDocument();
    expect(within(row).getByText(/Chequing/)).toBeInTheDocument();
    expect(within(row).getByText(/2\.0 kB/)).toBeInTheDocument();
  });

  it('describes the provider when there is no path', async () => {
    mockList.mockResolvedValue(
      pageOf([
        item('db', txParent, { location: { provider: 'database', path: null, pathKind: null, pathWithheld: false } }),
        item('gone', txParent, { location: { provider: 'ftp', path: null, pathKind: null, pathWithheld: false } }),
      ]),
    );
    await renderPage();
    expect(screen.getByText('Stored in the database')).toBeInTheDocument();
    expect(
      screen.getByText('No path is available for this file'),
    ).toBeInTheDocument();
  });

  it('shows the scan original beside its file', async () => {
    mockList.mockResolvedValue(
      pageOf([item('scan', txParent, { originalAttachmentId: 'o', originalByteSize: 4096 })]),
    );
    await renderPage();
    expect(screen.getByText(/Original photo:/)).toBeInTheDocument();
  });

  it('renders null labels as unknown, never blank', async () => {
    mockList.mockResolvedValue(
      pageOf([
        item('a', {
          kind: 'transaction',
          id: 'tx-9',
          date: null,
          payeeName: null,
          amount: null,
          currencyCode: null,
          accountId: null,
          accountName: null,
          linkedInvestmentTransactionId: null,
        }),
        item('b', { kind: 'warranty', id: 'w-1', name: null }),
        item('c', {
          kind: 'shared-entry',
          id: 'e-1',
          groupId: null,
          groupName: null,
          title: 'Dinner',
          entryDate: null,
        }),
      ]),
    );
    await renderPage();
    expect(screen.getAllByText(/Unavailable: the item this file is attached to/)).toHaveLength(2);
    expect(screen.getByText('Dinner')).toBeInTheDocument();
    expect(screen.getByText('In Unknown')).toBeInTheDocument();
  });

  it('shows the upload day in the preferred timezone, not the UTC date', async () => {
    await act(async () => {
      usePreferencesStore.setState({
        preferences: { timezone: 'America/Toronto', timeFormat: '24h', dateFormat: 'YYYY-MM-DD' },
      } as never);
    });
    mockList.mockResolvedValue(
      pageOf([item('late', txParent, { createdAt: '2026-03-05T02:30:00.000Z' })]),
    );
    await renderPage();
    const row = screen.getByText('late.pdf').closest('tr') as HTMLElement;
    expect(within(row).getByText(/2026-03-04/)).toBeInTheDocument();
    expect(within(row).queryByText(/2026-03-05/)).not.toBeInTheDocument();
  });

  it('opens the preview with the saved attachment', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(screen.getByTestId('preview')).toHaveTextContent('doc-1:doc-1.pdf');
  });

  it('opens the transaction in a modal after loading it by id, then refetches on save', async () => {
    mockGetTransaction.mockResolvedValue({ id: 'tx-1' });
    await renderPage();
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Edit transaction' }),
      );
    });
    expect(mockGetTransaction).toHaveBeenCalledWith('tx-1');
    expect(await screen.findByTestId('transaction-form')).toHaveTextContent('tx-1');
    mockList.mockClear();
    await act(async () => {
      fireEvent.click(screen.getByText('save-form'));
    });
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('transaction-form')).not.toBeInTheDocument();
  });

  it('sends a transaction linked to an investment to Investments instead of the form', async () => {
    mockList.mockResolvedValue(
      pageOf([item('inv', { ...txParent, linkedInvestmentTransactionId: 'inv-9' } as DocumentParent)]),
    );
    await renderPage();
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Edit transaction' }),
      );
    });
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('linked to an investment'));
    expect(useRouter().push).toHaveBeenCalledWith('/investments?edit=inv-9');
    expect(mockGetTransaction).not.toHaveBeenCalled();
    expect(screen.queryByTestId('transaction-form')).not.toBeInTheDocument();
  });

  it('toasts when the transaction cannot be loaded', async () => {
    mockGetTransaction.mockRejectedValue(new Error('nope'));
    await renderPage();
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'Edit transaction' }),
      );
    });
    expect(toast.error).toHaveBeenCalledWith('The transaction could not be loaded. Try again.');
    expect(screen.queryByTestId('transaction-form')).not.toBeInTheDocument();
  });

  it.each([
    [
      'transaction',
      txParent,
      'View in Transactions',
      '/transactions?accountStatus=all&targetTransactionId=tx-1',
    ],
    [
      'warranty',
      { kind: 'warranty', id: 'w-1', name: 'Fridge' } as DocumentParent,
      'Open warranty',
      '/warranties/w-1',
    ],
    [
      'account',
      { kind: 'account', id: 'a-1', name: 'Savings' } as DocumentParent,
      'Open account',
      '/accounts/a-1',
    ],
    [
      'account-statement',
      {
        kind: 'account-statement',
        id: 's-1',
        accountId: 'a-2',
        accountName: 'Visa',
        statementDate: '2026-01-31',
      } as DocumentParent,
      'Open account',
      '/accounts/a-2',
    ],
    [
      'shared-group',
      { kind: 'shared-group', id: 'g-1', name: 'Trip' } as DocumentParent,
      'Open shared group',
      '/shared-expenses/g-1',
    ],
    [
      'shared-entry',
      {
        kind: 'shared-entry',
        id: 'e-1',
        groupId: 'g-2',
        groupName: 'Flat',
        title: 'Rent',
        entryDate: '2026-01-01',
      } as DocumentParent,
      'Open shared group',
      '/shared-expenses/g-2',
    ],
  ])('links a %s document to its source', async (_kind, parent, label, href) => {
    mockList.mockResolvedValue(pageOf([item('x', parent)]));
    await renderPage();
    if (label === 'View in Transactions') {
      await chooseFromMore(label);
    } else {
      fireEvent.click(screen.getByRole('button', { name: label }));
    }
    expect(useRouter().push).toHaveBeenCalledWith(href);
  });

  it('offers no link for a statement whose account is unknown', async () => {
    mockList.mockResolvedValue(
      pageOf([
        item('x', {
          kind: 'account-statement',
          id: 's-1',
          accountId: null,
          accountName: null,
          statementDate: null,
        }),
      ]),
    );
    await renderPage();
    expect(screen.queryByRole('button', { name: /Open/ })).not.toBeInTheDocument();
  });

  it('sorts server-side: first click on a column, then the reverse', async () => {
    await renderPage();
    mockList.mockClear();
    await act(async () => {
      fireEvent.click(screen.getByRole('columnheader', { name: /Filename/ }));
    });
    expect(mockList).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'filename', order: 'asc', page: 1 }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('columnheader', { name: /Filename/ }));
    });
    expect(mockList).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'filename', order: 'desc' }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('columnheader', { name: /Size/ }));
    });
    expect(mockList).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'byteSize', order: 'desc' }),
    );
  });

  it('filters by what the document is attached to and returns to page 1', async () => {
    mockList.mockResolvedValue(pageOf([item('doc-1', txParent)], { page: 2, totalPages: 3, total: 60 }));
    await renderPage();
    mockList.mockClear();
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Attached to'), {
        target: { value: 'account-statement' },
      });
    });
    expect(mockList).toHaveBeenLastCalledWith(
      expect.objectContaining({ parentKind: 'account-statement', page: 1 }),
    );
  });

  it('searches by filename after a pause', async () => {
    await renderPage();
    mockList.mockClear();
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Search by filename'), {
        target: { value: '  receipt ' },
      });
    });
    await waitFor(() =>
      expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'receipt' })),
    );
  });

  it('pages through the list', async () => {
    mockList.mockResolvedValue(
      pageOf([item('doc-1', txParent)], { total: 60, totalPages: 3, hasMore: true }),
    );
    await renderPage();
    mockList.mockClear();
    await act(async () => {
      fireEvent.click(screen.getByTitle('Next page'));
    });
    expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
  });

  it('deletes after confirmation, toasts and refetches the list and the summary', async () => {
    mockDelete.mockResolvedValue(undefined);
    await renderPage();
    await chooseFromMore('Delete');
    mockList.mockClear();
    mockSummary.mockClear();
    const dialog = await screen.findByRole('dialog');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    });
    expect(mockDelete).toHaveBeenCalledWith('doc-1');
    expect(toast.success).toHaveBeenCalledWith('Attachment deleted');
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(1));
    expect(mockSummary).toHaveBeenCalledTimes(1);
  });

  it('sends one DELETE for a double-clicked confirm', async () => {
    let resolveDelete: () => void = () => {};
    mockDelete.mockReturnValue(new Promise<void>((res) => (resolveDelete = res)));
    await renderPage();
    await chooseFromMore('Delete');
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Delete' });
    await act(async () => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });
    expect(mockDelete).toHaveBeenCalledTimes(1);
    await act(async () => resolveDelete());
  });

  it('opens the long-press sheet with the same actions, titled by the filename', async () => {
    await renderPage();
    const row = screen.getByText('doc-1.pdf').closest('tr') as HTMLElement;
    await act(async () => {
      fireEvent.contextMenu(row);
    });
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText('doc-1.pdf')).toBeInTheDocument();
    for (const name of ['Preview', 'Edit transaction', 'View in Transactions', 'Delete']) {
      expect(within(sheet).getByRole('button', { name })).toBeInTheDocument();
    }
    fireEvent.click(within(sheet).getByRole('button', { name: 'Preview' }));
    expect(screen.getByTestId('preview')).toBeInTheDocument();
  });

  it('offers the row density toggle', async () => {
    await renderPage();
    expect(screen.getByTitle('Toggle row density')).toBeInTheDocument();
  });

  it('disables the previous rows and hides the pager while the next page loads', async () => {
    mockList.mockResolvedValue(
      pageOf([item('doc-1', txParent)], { total: 60, totalPages: 3, hasMore: true }),
    );
    await renderPage();
    expect(screen.getByTitle('Next page')).toBeInTheDocument();
    mockList.mockReturnValue(new Promise(() => {}));
    await act(async () => {
      fireEvent.click(screen.getByTitle('Next page'));
    });
    expect(screen.getByText('doc-1.pdf')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit transaction' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(await screen.findByRole('menuitem', { name: 'View in Transactions' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toBeDisabled();
    expect(screen.queryByTitle('Next page')).not.toBeInTheDocument();
  });

  it('steps back to the last page with rows when the requested page came back empty', async () => {
    mockList.mockResolvedValueOnce(
      pageOf([item('doc-1', txParent)], { total: 60, totalPages: 3, hasMore: true }),
    );
    await renderPage();
    mockList.mockResolvedValueOnce(pageOf([], { page: 2, total: 10, totalPages: 1 }));
    mockList.mockResolvedValue(pageOf([item('doc-1', txParent)], { page: 1, total: 10, totalPages: 1 }));
    await act(async () => {
      fireEvent.click(screen.getByTitle('Next page'));
    });
    await waitFor(() => expect(mockList).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 })));
    expect(screen.queryByText('No documents yet')).not.toBeInTheDocument();
    expect(await screen.findByText('doc-1.pdf')).toBeInTheDocument();
  });

  it('keeps the row and toasts when the delete fails', async () => {
    mockDelete.mockRejectedValue(new Error('no'));
    await renderPage();
    await chooseFromMore('Delete');
    const dialog = await screen.findByRole('dialog');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    });
    expect(toast.error).toHaveBeenCalled();
    expect(screen.getByText('doc-1.pdf')).toBeInTheDocument();
  });

  it('does not delete when the confirmation is cancelled', async () => {
    await renderPage();
    await chooseFromMore('Delete');
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('shows the summary and says so when it fails, leaving the list intact', async () => {
    mockSummary.mockRejectedValue(new Error('boom'));
    await renderPage();
    expect(screen.getByText(/The totals could not be loaded/)).toBeInTheDocument();
    expect(screen.getByText('doc-1.pdf')).toBeInTheDocument();
  });
});
