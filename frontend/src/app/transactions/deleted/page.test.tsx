import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@/test/render';
import DeletedTransactionsPage from './page';
import { transactionsApi } from '@/lib/transactions';
import { accountsApi } from '@/lib/accounts';
import type { DeletedTransactionRecord } from '@/types/transaction';

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/components/auth/ProtectedRoute', () => ({
  ProtectedRoute: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/layout/PageHeader', () => ({
  PageHeader: ({ title, help }: { title: string; help?: string }) => (
    <h1 data-help={help}>{title}</h1>
  ),
}));
vi.mock('@/hooks/useMainAccountName', () => ({
  useAccountOptionLabel: () => (a: { name: string }) => a.name,
}));
// IconSelect is not a native select; a stub keeps these tests on the page's own logic.
vi.mock('@/components/accounts/shared/AccountSelect', () => ({
  AccountSelect: ({ label, value, onChange, options }: any) => (
    <select aria-label={label} value={value} onChange={onChange}>
      {options.map((o: any) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock('@/lib/transactions', () => ({ transactionsApi: { getDeleted: vi.fn() } }));
vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    getAll: vi.fn().mockResolvedValue([
      { id: 'a1', name: 'Chequing', isJoint: false },
      { id: 'a2', name: 'Shared', isJoint: true },
    ]),
  },
}));

const getDeleted = vi.mocked(transactionsApi.getDeleted);

const row = (over: Partial<DeletedTransactionRecord> = {}): DeletedTransactionRecord => ({
  id: 'd1',
  transactionId: 't1',
  accountId: 'a1',
  accountName: 'Chequing',
  transactionDate: '2026-03-04',
  amount: -1234.5,
  currencyCode: 'USD',
  payeeName: 'Corner Shop',
  categoryName: 'Groceries',
  description: null,
  isTransfer: false,
  isSplit: false,
  deletedBy: 'self',
  deletedVia: 'app',
  deletedAt: '2026-03-05T12:00:00.000Z',
  restoredAt: null,
  superseded: false,
  ...over,
});

const page = (data: DeletedTransactionRecord[], total = data.length, totalPages = 1) => ({
  data,
  pagination: { page: 1, limit: 50, total, totalPages, hasMore: false },
});

async function renderPage() {
  await act(async () => {
    render(<DeletedTransactionsPage />);
  });
}

describe('DeletedTransactionsPage', () => {
  beforeEach(() => {
    getDeleted.mockReset();
  });

  it('renders rows with the amount in its own currency and the guide link', async () => {
    getDeleted.mockResolvedValue(page([row()]));
    await renderPage();
    await waitFor(() => expect(screen.getAllByText('Corner Shop').length).toBeGreaterThan(0));
    expect(screen.getAllByText('-1,234.50 USD').length).toBeGreaterThan(0);
    // The phone markup keeps the date (the Date column is hidden below sm).
    expect(screen.getByTestId('deleted-date-caption')).toHaveTextContent(/2026|03|04/);
    expect(screen.getByRole('heading', { name: 'Deleted Transactions' })).toHaveAttribute(
      'data-help',
      'deletedTransactions',
    );
    // Joint accounts are not the owner's to filter by.
    expect(screen.queryByRole('option', { name: 'Shared' })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Chequing' })).toBeInTheDocument();
  });

  it('names every row\'s own currency code, once, and never a symbol', async () => {
    getDeleted.mockResolvedValue(
      page([row({ id: 'u' }), row({ id: 'c', currencyCode: 'CAD', amount: -129.99 }), row({ id: 'j', currencyCode: 'JPY', amount: -500 })]),
    );
    await renderPage();
    await waitFor(() => expect(screen.getAllByText('-129.99 CAD').length).toBe(1));
    expect(screen.getAllByText('-1,234.50 USD')).toHaveLength(1);
    expect(screen.getAllByText('-500 JPY')).toHaveLength(1);
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
  });

  it('shows a null or unrecognised author and source as unknown', async () => {
    getDeleted.mockResolvedValue(
      page([row({ deletedBy: null, deletedVia: 'future-source' as never, accountName: null })]),
    );
    await renderPage();
    await waitFor(() => expect(screen.getAllByText('Corner Shop').length).toBeGreaterThan(0));
    expect(screen.getAllByText('Unknown').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Deleted account').length).toBeGreaterThan(0);
  });

  it('marks a restored row and a replaced row', async () => {
    getDeleted.mockResolvedValue(
      page([row({ restoredAt: '2026-03-06T12:00:00.000Z' }), row({ id: 'd2', superseded: true })]),
    );
    await renderPage();
    await waitFor(() => expect(screen.getAllByText(/^Restored /).length).toBeGreaterThan(0));
    expect(screen.getAllByText('Replaced by an edit').length).toBeGreaterThan(0);
  });

  it('labels a transfer with no category as Transfer', async () => {
    getDeleted.mockResolvedValue(page([row({ categoryName: null, isTransfer: true })]));
    await renderPage();
    await waitFor(() => expect(screen.getAllByText(/Transfer/).length).toBeGreaterThan(0));
  });

  it('names a split and an uncategorized row, and shows the description when there is no payee', async () => {
    getDeleted.mockResolvedValue(
      page([
        row({ categoryName: null, isSplit: true }),
        row({ id: 'd2', categoryName: null, payeeName: null, description: 'Cash for the fair' }),
      ]),
    );
    await renderPage();
    await waitFor(() => expect(screen.getAllByText(/Split/).length).toBeGreaterThan(0));
    expect(screen.getAllByText(/Uncategorized/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Cash for the fair').length).toBeGreaterThan(0);
  });

  it('says the filters match nothing, not that nothing was recorded', async () => {
    getDeleted.mockResolvedValue(page([]));
    await renderPage();
    await waitFor(() => expect(screen.getByText('No deleted transactions')).toBeInTheDocument());
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Account'), { target: { value: 'a1' } });
    });
    await waitFor(() =>
      expect(screen.getByText('No deleted transactions match these filters')).toBeInTheDocument(),
    );
    expect(screen.queryByText('No deleted transactions')).not.toBeInTheDocument();
  });

  it('keeps the spinner, not the nothing-recorded wording, while the cleared search loads', async () => {
    getDeleted.mockResolvedValue(page([]));
    await renderPage();
    await waitFor(() => expect(screen.getByText('No deleted transactions')).toBeInTheDocument());
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Account'), { target: { value: 'a1' } });
    });
    await waitFor(() =>
      expect(screen.getByText('No deleted transactions match these filters')).toBeInTheDocument(),
    );
    // Clear the filter; its answer is still pending.
    getDeleted.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Account'), { target: { value: '' } });
    });
    expect(screen.queryByText('No deleted transactions')).not.toBeInTheDocument();
    expect(screen.queryByText('No deleted transactions match these filters')).not.toBeInTheDocument();
    expect(screen.getByText('Loading deleted transactions...')).toBeInTheDocument();
  });

  it('hints at a range that ends before it starts and asks nothing', async () => {
    getDeleted.mockResolvedValue(page([row()]));
    await renderPage();
    await waitFor(() => expect(getDeleted).toHaveBeenCalled());
    getDeleted.mockClear();
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Deleted From'), { target: { value: '2026-05-10' } });
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Deleted To'), { target: { value: '2026-05-01' } });
    });
    expect(screen.getByText('Deleted From must not be later than Deleted To.')).toBeInTheDocument();
    expect(getDeleted.mock.calls.every(([q]) => !(q?.from && q?.to))).toBe(true);
  });

  it('says a failed accounts lookup failed and keeps All accounts usable', async () => {
    vi.mocked(accountsApi.getAll).mockRejectedValueOnce(new Error('boom'));
    getDeleted.mockResolvedValue(page([row()]));
    await renderPage();
    await waitFor(() => expect(screen.getByText('Accounts could not be loaded.')).toBeInTheDocument());
    expect(screen.getByRole('option', { name: 'All accounts' })).toBeInTheDocument();
  });

  it('keeps the pager and the last rows while the next page loads', async () => {
    let release: (v: ReturnType<typeof page>) => void = () => {};
    getDeleted.mockResolvedValueOnce(page([row()], 120, 3));
    await renderPage();
    await waitFor(() => expect(screen.getAllByText('Corner Shop').length).toBeGreaterThan(0));
    getDeleted.mockReturnValueOnce(new Promise((r) => (release = r)));
    await act(async () => {
      fireEvent.click(screen.getAllByTitle('Next page')[0]);
    });
    // Next page still on the wire: the pager and the old rows are still drawn.
    expect(screen.getAllByTitle('Next page').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Corner Shop').length).toBeGreaterThan(0);
    await act(async () => {
      release(page([row({ payeeName: 'Later Shop' })], 120, 3));
    });
    await waitFor(() => expect(screen.getAllByText('Later Shop').length).toBeGreaterThan(0));
  });

  it('shows the empty state for an empty answer', async () => {
    getDeleted.mockResolvedValue(page([]));
    await renderPage();
    await waitFor(() => expect(screen.getByText('No deleted transactions')).toBeInTheDocument());
  });

  it('shows a failed request as an error, never as an empty list, and retries', async () => {
    getDeleted.mockRejectedValueOnce({ response: { status: 500 } });
    getDeleted.mockResolvedValue(page([row()]));
    await renderPage();
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByText('Failed to load deleted transactions')).toBeInTheDocument();
    expect(screen.queryByText('No deleted transactions')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    });
    await waitFor(() => expect(screen.getAllByText('Corner Shop').length).toBeGreaterThan(0));
  });

  it('explains a 403 for a delegate without offering a retry', async () => {
    getDeleted.mockRejectedValue({ response: { status: 403 } });
    await renderPage();
    await waitFor(() => expect(screen.getByText('Not available')).toBeInTheDocument());
    expect(screen.getByText(/Only the account owner/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try Again' })).not.toBeInTheDocument();
  });

  it('sends includeSuperseded only when the toggle is on', async () => {
    getDeleted.mockResolvedValue(page([row()]));
    await renderPage();
    await waitFor(() => expect(getDeleted).toHaveBeenCalled());
    expect(getDeleted.mock.calls.at(-1)?.[0]?.includeSuperseded).toBeUndefined();
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Show rows replaced by edits' }));
    });
    await waitFor(() => expect(getDeleted.mock.calls.at(-1)?.[0]?.includeSuperseded).toBe(true));
  });

  it('toggles replaced rows when the visible text is clicked', async () => {
    getDeleted.mockResolvedValue(page([row()]));
    await renderPage();
    await waitFor(() => expect(getDeleted).toHaveBeenCalled());
    await act(async () => {
      fireEvent.click(screen.getByText('Show rows replaced by edits'));
    });
    await waitFor(() => expect(getDeleted.mock.calls.at(-1)?.[0]?.includeSuperseded).toBe(true));
    // One accessible name, not two.
    expect(screen.getAllByLabelText('Show rows replaced by edits')).toHaveLength(1);
  });

  it('shows the description under a payee, so a description match is explained', async () => {
    getDeleted.mockResolvedValue(page([row({ description: 'birthday cake' })]));
    await renderPage();
    await waitFor(() => expect(screen.getAllByText('birthday cake').length).toBeGreaterThan(0));
    expect(screen.getAllByText('Corner Shop').length).toBeGreaterThan(0);
  });

  it('sends exactly one request for a typed search, on page 1', async () => {
    getDeleted.mockResolvedValue(page([row()], 120, 3));
    await renderPage();
    await waitFor(() => expect(screen.getAllByText('Corner Shop').length).toBeGreaterThan(0));
    await act(async () => {
      fireEvent.click(screen.getAllByTitle('Next page')[0]);
    });
    await waitFor(() => expect(getDeleted.mock.calls.at(-1)?.[0]?.page).toBe(2));
    getDeleted.mockClear();
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText('Search by payee, category or description...'), {
        target: { value: 'cake' },
      });
    });
    await waitFor(() => expect(getDeleted).toHaveBeenCalled());
    expect(getDeleted).toHaveBeenCalledTimes(1);
    expect(getDeleted.mock.calls[0][0]).toMatchObject({ search: 'cake', page: 1 });
  });

  it('sends the account filter and returns to page 1', async () => {
    getDeleted.mockResolvedValue(page([row()], 120, 3));
    await renderPage();
    await waitFor(() => expect(getDeleted).toHaveBeenCalled());
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Account'), { target: { value: 'a1' } });
    });
    await waitFor(() => expect(getDeleted.mock.calls.at(-1)?.[0]).toMatchObject({ accountId: 'a1', page: 1 }));
  });
});
