import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import toast from 'react-hot-toast';
import { act, fireEvent, render, screen, within } from '@/test/render';
import type { BankSyncDownloadedRow, BankSyncDownloadedTransactions } from '@/types/bank-sync';
import { BankSyncDownloadsModal } from './BankSyncDownloadsModal';

const mockGet = vi.fn();
const mockRemove = vi.fn();
const mockPreviewAccount = vi.fn();
const mockSyncAccount = vi.fn();

vi.mock('@/lib/bank-sync', () => ({
  bankSyncApi: {
    getDownloadedTransactions: (...args: unknown[]) => mockGet(...args),
    removeExceptions: (...args: unknown[]) => mockRemove(...args),
    previewAccount: (...args: unknown[]) => mockPreviewAccount(...args),
    syncAccount: (...args: unknown[]) => mockSyncAccount(...args),
  },
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (amount: number, code?: string) => `${code ?? '???'} ${amount.toFixed(2)}`,
      formatNumber: (amount: number) => `n ${amount.toFixed(2)}`,
    }),
  };
});

vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({
    formatDate: (d: string) => `on ${d.slice(0, 10)}`,
    formatDateTime: (d: string) => `at ${d}`,
    dateFormat: 'YYYY-MM-DD',
    datePattern: 'YYYY-MM-DD',
  }),
}));

const row = (
  payeeText: string,
  outcome: BankSyncDownloadedRow['outcome'],
  over: Partial<BankSyncDownloadedRow> = {},
): BankSyncDownloadedRow => ({
  outcome,
  exceptionKey: null,
  transactionDeleted: false,
  refusalReason: null,
  transactionDate: '2026-09-10',
  amount: '-50.0000',
  currencyCode: 'PLN',
  payeeText,
  description: null,
  referenceNumber: null,
  ...over,
});

const list = (
  rows: BankSyncDownloadedRow[],
  over: Partial<NonNullable<BankSyncDownloadedTransactions['download']>> = {},
): BankSyncDownloadedTransactions => ({
  bankAccountId: 'ba-1',
  currencyCode: 'PLN',
  missing: null,
  download: {
    fetchedAt: '2026-09-30T12:00:00.000Z',
    dateFrom: '2026-09-01',
    dateTo: '2026-09-30',
    pending: 0,
    rows,
    ...over,
  },
});

const exception = row('Mistake', 'excluded', { exceptionKey: 'ref:x1' });

async function open(over: { connectionActive?: boolean; needsPreview?: boolean } = {}) {
  const props = { onClose: vi.fn(), onExceptionRemoved: vi.fn() };
  await act(async () => {
    render(
      <BankSyncDownloadsModal
        isOpen
        bankAccountId="ba-1"
        accountName="Checking"
        connectionActive
        needsPreview={false}
        {...over}
        {...props}
      />,
    );
  });
  return props;
}
const rowOf = (payee: string) => screen.getByText(payee).closest('tr') as HTMLElement;
const click = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('BankSyncDownloadsModal (spec section 7c)', () => {
  it('names what happened to each row, with the time and the days of the download', async () => {
    mockGet.mockResolvedValue(
      list(
        [
          row('One', 'imported'),
          row('Two', 'merged'),
          row('Three', 'kept'),
          row('Four', 'replaced'),
          row('Five', 'in_monize'),
          exception,
          row('Seven', 'waiting'),
          row('Eight', 'not_imported'),
          row('Nine', 'refused', { refusalReason: 'currency_mismatch', currencyCode: 'EUR' }),
          row('Ten', 'before_cutoff'),
          row('Eleven', 'imported', { transactionDeleted: true }),
        ],
        { pending: 2 },
      ),
    );
    await open();
    for (const [payee, label] of [
      ['One', 'Imported'],
      ['Two', 'Merged'],
      ['Three', 'Kept existing'],
      ['Four', 'Replaced existing'],
      ['Five', 'Already in Monize'],
      ['Mistake', 'Exception'],
      ['Seven', 'Waiting for your decision'],
      ['Eight', 'Not imported yet'],
      ['Nine', 'Refused'],
      ['Ten', 'Before the start date'],
    ]) {
      expect(within(rowOf(payee)).getByText(label)).toBeInTheDocument();
    }
    expect(within(rowOf('Nine')).getByText('Other currency')).toBeInTheDocument();
    expect(within(rowOf('Nine')).getByText('EUR -50.00')).toBeInTheDocument();
    expect(within(rowOf('Eight')).getByText(/^The next sync imports it, or asks you first/)).toBeInTheDocument();
    expect(
      within(rowOf('Eleven')).getByText(
        'Its transaction was deleted in Monize, even if the deletion was undone later. No sync imports it again.',
      ),
    ).toBeInTheDocument();
    expect(within(rowOf('One')).queryByText(/was deleted/)).not.toBeInTheDocument();
    expect(
      screen.getByText('Downloaded at at 2026-09-30T12:00:00.000Z, for the dates on 2026-09-01 to on 2026-09-30.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/^2 transactions were still pending/)).toBeInTheDocument();
  });

  it('only reads: opening it neither previews nor syncs nor removes anything', async () => {
    mockGet.mockResolvedValue(list([exception]));
    await open();
    expect(mockGet).toHaveBeenCalledWith('ba-1');
    for (const write of [mockPreviewAccount, mockSyncAccount, mockRemove]) {
      expect(write).not.toHaveBeenCalled();
    }
  });

  it('finds the exceptions in their own tab, and offers no tab without rows', async () => {
    mockGet.mockResolvedValue(list([row('One', 'imported'), exception]));
    await open();
    const tabs = within(screen.getByRole('group', { name: 'Show transactions' })).getAllByRole('button');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['All (2)', 'Imported (1)', 'Exception (1)']);
    await click('Exception (1)');
    expect(screen.queryByText('One')).not.toBeInTheDocument();
    expect(screen.getByText('Mistake')).toBeInTheDocument();
  });

  it('takes one exception back, says that it waits now, and reads the list again', async () => {
    mockGet
      .mockResolvedValueOnce(list([row('One', 'imported'), exception]))
      .mockResolvedValue(list([row('One', 'imported'), row('Mistake', 'waiting')]));
    mockRemove.mockResolvedValue({ removed: 1, waiting: 1 });
    const { onExceptionRemoved } = await open();
    await click('Exception (1)');
    await click('Remove Mistake from the exceptions');
    expect(mockRemove).toHaveBeenCalledWith('ba-1', ['ref:x1']);
    expect(toast.success).toHaveBeenCalledWith(
      'Removed from the exceptions. It now waits for your decision: open Review on the account.',
    );
    expect(onExceptionRemoved).toHaveBeenCalledTimes(1);
    // Its tab is gone with it, so the whole list shows again.
    expect(screen.getByRole('button', { name: 'All (2)' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(rowOf('Mistake')).getByText('Waiting for your decision')).toBeInTheDocument();
  });

  it.each([
    [{ removed: 1, waiting: 0 }, 'Removed from the exceptions'],
    [{ removed: 0, waiting: 0 }, 'Nothing was removed from the exceptions'],
  ])('reports %o as it is', async (answer, message) => {
    mockGet.mockResolvedValue(list([exception]));
    mockRemove.mockResolvedValue(answer);
    await open();
    await click('Remove Mistake from the exceptions');
    expect(toast.success).toHaveBeenCalledWith(message);
  });

  it.each([
    [{ connectionActive: false }, /renew the connection, then open Review/],
    [{ needsPreview: true }, /confirm the first import, then open Review/],
  ])('says what comes before the review where the account shows none: %o', async (state, message) => {
    mockGet.mockResolvedValue(list([exception]));
    mockRemove.mockResolvedValue({ removed: 1, waiting: 1 });
    await open(state);
    await click('Remove Mistake from the exceptions');
    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(message));
  });

  it('keeps the list and says so when the removal fails', async () => {
    mockGet.mockResolvedValue(list([exception]));
    mockRemove.mockRejectedValue(new Error('x'));
    await open();
    await click('Remove Mistake from the exceptions');
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Remove Mistake from the exceptions' })).toBeEnabled();
  });

  it('reads the list again when the server refuses because a sync replaced it', async () => {
    mockGet.mockResolvedValueOnce(list([exception])).mockResolvedValue(list([row('Newer', 'imported')]));
    mockRemove.mockRejectedValue(
      new AxiosError('failed', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 409,
        statusText: '',
        headers: {},
        config: { headers: new AxiosHeaders() },
        data: { message: 'The list changed' },
      }),
    );
    await open();
    await click('Remove Mistake from the exceptions');
    expect(toast.error).toHaveBeenCalledWith('The list changed');
    expect(screen.getByText('Newer')).toBeInTheDocument();
    expect(screen.queryByText('Mistake')).not.toBeInTheDocument();
  });

  it.each([
    ['none', true, 'No download is kept for this account yet', /^Choose Sync now/],
    ['none', false, 'No download is kept for this account yet', /^Renew the connection/],
    ['unreadable', true, 'The last download cannot be read', /another encryption key. Choose Sync now/],
    ['unreadable', false, 'The last download cannot be read', /another encryption key. Renew/],
  ] as const)(
    'says why there is nothing to show and what to do: %s, connection active %s',
    async (missing, connectionActive, title, help) => {
      mockGet.mockResolvedValue({ bankAccountId: 'ba-1', currencyCode: 'PLN', download: null, missing });
      await open({ connectionActive });
      expect(screen.getByText(title)).toBeInTheDocument();
      expect(screen.getByText(help)).toBeInTheDocument();
    },
  );

  it('says a new row waits for the first import while that is not confirmed', async () => {
    mockGet.mockResolvedValue(list([row('Eight', 'not_imported')]));
    await open({ needsPreview: true });
    expect(screen.getByText('You decide about it in the preview of the first import.')).toBeInTheDocument();
  });

  it('shows a failed read as a failure, never as an empty list, and reads again on request', async () => {
    mockGet.mockRejectedValueOnce(new Error('x')).mockResolvedValue(list([]));
    await open();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('No download is kept for this account yet')).not.toBeInTheDocument();
    await click('Try again');
    expect(screen.getByText('The bank returned no transactions for this period.')).toBeInTheDocument();
  });

  it('says that nothing is booked yet when the download held only pending transactions', async () => {
    mockGet.mockResolvedValue(list([], { pending: 2 }));
    await open();
    expect(screen.getByText(/2 transactions were still pending at the bank/)).toBeInTheDocument();
    expect(screen.getByText('No booked transactions in this download.')).toBeInTheDocument();
    expect(
      screen.queryByText('The bank returned no transactions for this period.'),
    ).not.toBeInTheDocument();
  });

  it('shows a card per row on a phone', async () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((media: string) => ({
      matches: media === '(max-width: 639px)',
      media,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    try {
      mockGet.mockResolvedValue(
        list([row('One', 'imported', { description: 'Groceries', referenceNumber: 'REF-1' })]),
      );
      await open();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
      const card = screen.getByText('One').closest('li') as HTMLElement;
      for (const text of ['Groceries', 'REF-1', 'PLN -50.00', 'Imported']) {
        expect(within(card).getByText(text)).toBeInTheDocument();
      }
    } finally {
      window.matchMedia = original;
    }
  });
});
