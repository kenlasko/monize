import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@/test/render';
import { useAuthStore } from '@/store/authStore';
import type { Transaction } from '@/types/transaction';
import type { Warranty } from '@/types/warranty';
import {
  LINK_PICK_PAGE_SIZE,
  LINK_PICK_SEARCH_DEBOUNCE_MS,
  WarrantyLinkTransactionDialog,
} from './WarrantyLinkTransactionDialog';
import { isLinkablePurchase } from '@/lib/warranties';

const txApi = vi.hoisted(() => ({ getAll: vi.fn() }));
vi.mock('@/lib/transactions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/transactions')>()),
  transactionsApi: txApi,
}));
const warrantyApi = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('@/lib/warranties', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/warranties')>()),
  warrantiesApi: warrantyApi,
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

const ME = 'user-1';

const tx = (overrides: Partial<Transaction> = {}) =>
  ({
    id: 'tx-1',
    userId: ME,
    transactionDate: '2026-10-02',
    payeeName: 'Best Buy',
    payee: null,
    // Money crosses the wire as a string.
    amount: '-1299.9900',
    currencyCode: 'USD',
    description: null,
    parentTransactionId: null,
    isTransfer: false,
    isVoid: false,
    ...overrides,
  }) as unknown as Transaction;

const page = (rows: unknown[], hasMore = false) => ({
  data: rows,
  pagination: { page: 1, limit: LINK_PICK_PAGE_SIZE, total: rows.length, totalPages: 1, hasMore },
});

type DialogWarranty = Pick<Warranty, 'id' | 'purchaseDate' | 'linkedTransaction'>;
const UNLINKED: DialogWarranty = { id: 'w-1', purchaseDate: '2026-10-01', linkedTransaction: null };

const onClose = vi.fn();
const onLinked = vi.fn();

async function renderDialog(warranty: DialogWarranty = UNLINKED) {
  await act(async () => {
    render(<WarrantyLinkTransactionDialog warranty={warranty} onClose={onClose} onLinked={onLinked} />);
  });
  await act(async () => {});
}

describe('WarrantyLinkTransactionDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ user: { id: ME } as never });
    txApi.getAll.mockResolvedValue(page([tx()]));
  });

  afterEach(() => {
    // Unmount first: a store change under a mounted dialog is an update outside act().
    cleanup();
    useAuthStore.setState({ user: null });
  });

  it('starts three days before the purchase date and two weeks after it, one bounded page', async () => {
    await renderDialog();
    expect(screen.getByRole('dialog', { name: 'Link a Transaction' })).toBeInTheDocument();
    expect(txApi.getAll).toHaveBeenCalledWith({
      startDate: '2026-09-28',
      endDate: '2026-10-15',
      limit: LINK_PICK_PAGE_SIZE,
    });
    expect(screen.getByRole('button', { name: /Link the purchase of .*Best Buy/ })).toBeInTheDocument();
  });

  it('offers only the reader’s own parent rows that are not transfers, voids or the current link', async () => {
    txApi.getAll.mockResolvedValue(
      page([
        tx({ id: 'mine', payeeName: 'Mine' }),
        tx({ id: 'joint', payeeName: 'Joint', userId: 'someone-else' }),
        tx({ id: 'transfer', payeeName: 'Transfer', isTransfer: true }),
        tx({ id: 'void', payeeName: 'Void', isVoid: true }),
        tx({ id: 'split-line', payeeName: 'Split line', parentTransactionId: 'mine' }),
        tx({ id: 'current', payeeName: 'Current' }),
      ]),
    );
    await renderDialog({
      ...UNLINKED,
      linkedTransaction: {
        id: 'current',
        transactionDate: '2026-10-01',
        payeeName: 'Current',
        amount: -5,
        currencyCode: 'USD',
        accountId: 'acc-1',
      },
    });
    expect(screen.getByRole('dialog', { name: 'Change the Linked Transaction' })).toBeInTheDocument();
    const links = screen.getAllByRole('button', { name: /^Link the purchase of/ });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAccessibleName(/Mine/);
  });

  it('lists the purchases nearest the purchase date first, the register order breaking a tie', async () => {
    txApi.getAll.mockResolvedValue(
      page([
        tx({ id: 'late', payeeName: 'Late', transactionDate: '2026-10-14' }),
        tx({ id: 'next-day', payeeName: 'Next day', transactionDate: '2026-10-02' }),
        tx({ id: 'same-day', payeeName: 'Same day', transactionDate: '2026-10-01' }),
        tx({ id: 'day-before', payeeName: 'Day before', transactionDate: '2026-09-30' }),
      ]),
    );
    await renderDialog();
    const names = screen
      .getAllByRole('button', { name: /^Link the purchase of/ })
      .map((button) => button.getAttribute('aria-label')?.split(': ')[1]?.split(',')[0]);
    expect(names).toEqual(['Same day', 'Next day', 'Day before', 'Late']);
  });

  it('links the chosen purchase to the warranty and hands back the saved warranty', async () => {
    const saved = { id: 'w-1' };
    warrantyApi.update.mockResolvedValue(saved);
    await renderDialog();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Link the purchase of/ }));
    });
    expect(warrantyApi.update).toHaveBeenCalledWith('w-1', { transactionId: 'tx-1' });
    expect(onLinked).toHaveBeenCalledWith(saved);
  });

  it('says why a refused link failed and keeps the dialog open', async () => {
    warrantyApi.update.mockRejectedValue(new Error('nope'));
    await renderDialog();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Link the purchase of/ }));
    });
    expect(onLinked).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Link the purchase of/ })).toBeEnabled();
  });

  it('reports a failed read as an error with a retry, never as no transactions', async () => {
    txApi.getAll.mockRejectedValueOnce(new Error('down'));
    await renderDialog();
    expect(screen.getByText('The transactions could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText(/No transactions in these dates/)).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(txApi.getAll).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: /Link the purchase of/ })).toBeInTheDocument();
  });

  it('says when nothing in the range can be linked', async () => {
    txApi.getAll.mockResolvedValue(page([]));
    await renderDialog();
    expect(screen.getByText(/No transactions in these dates\. Widen the range/)).toBeInTheDocument();
  });

  it('searches once the typed text has rested', async () => {
    await renderDialog();
    await act(async () => {
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' laptop ' } });
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, LINK_PICK_SEARCH_DEBOUNCE_MS + 50));
    });
    expect(txApi.getAll).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'laptop' }));
  });

  it('asks to narrow the range rather than saying none when a full page was all left out', async () => {
    txApi.getAll.mockResolvedValue(page([tx({ isTransfer: true })], true));
    await renderDialog();
    expect(screen.queryByText(/No transactions in these dates/)).not.toBeInTheDocument();
    expect(screen.getByText(/Showing the first 200/)).toBeInTheDocument();
  });

  it('says a page was cut short', async () => {
    txApi.getAll.mockResolvedValue(page([tx()], true));
    await renderDialog();
    expect(screen.getByText(/Showing the first 200/)).toBeInTheDocument();
  });

  it('closes on Cancel', async () => {
    await renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('isLinkablePurchase', () => {
  it('refuses every row when nobody is signed in', () => {
    expect(isLinkablePurchase(tx(), undefined)).toBe(false);
    expect(isLinkablePurchase(tx(), ME)).toBe(true);
  });
});
