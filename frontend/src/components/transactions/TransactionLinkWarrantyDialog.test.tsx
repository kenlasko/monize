import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@/test/render';
import type { Warranty } from '@/types/warranty';
import {
  LINK_WARRANTY_PAGE_SIZE,
  LINK_WARRANTY_SEARCH_DEBOUNCE_MS,
  TransactionLinkWarrantyDialog,
} from './TransactionLinkWarrantyDialog';

const api = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn() }));
vi.mock('@/lib/warranties', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/warranties')>()),
  warrantiesApi: api,
}));
vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ formatDate: (d: string) => `D(${d})` }),
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

function makeWarranty(overrides: Partial<Warranty> = {}): Warranty {
  return {
    id: 'w-1',
    name: 'Dishwasher',
    vendorName: null,
    payeeId: null,
    payee: null,
    modelNumber: null,
    serialNumbers: [],
    warrantyKind: 'manufacturer',
    purchaseDate: '2026-01-10',
    expiresOn: '2028-01-10',
    isLifetime: false,
    purchasePrice: null,
    currencyCode: null,
    productUrl: null,
    notes: null,
    today: '2026-10-21',
    status: 'active',
    daysLeft: 446,
    documentCount: 0,
    openClaimCount: 0,
    linkedTransactionHidden: false,
    linkedTransaction: null,
    archivedAt: null,
    createdAt: '2026-01-10T00:00:00Z',
    updatedAt: '2026-01-10T00:00:00Z',
    ...overrides,
  };
}

const page = (rows: Warranty[], hasMore = false) => ({
  data: rows,
  pagination: { page: 1, limit: LINK_WARRANTY_PAGE_SIZE, total: rows.length, totalPages: 1, hasMore },
});

const onClose = vi.fn();
const onLinked = vi.fn();

async function renderDialog() {
  await act(async () => {
    render(<TransactionLinkWarrantyDialog transactionId="tx-1" onClose={onClose} onLinked={onLinked} />);
  });
  await act(async () => {});
}

describe('TransactionLinkWarrantyDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.list.mockResolvedValue(
      page([
        makeWarranty({ id: 'free', name: 'Fridge', vendorName: 'Costco' }),
        makeWarranty({ id: 'elsewhere', name: 'Laptop', transactionId: 'tx-other' }),
        makeWarranty({ id: 'here', name: 'Headphones', transactionId: 'tx-1' }),
      ]),
    );
  });

  it("lists the reader's current warranties by name, without those already on this transaction", async () => {
    await renderDialog();
    expect(screen.getByRole('dialog', { name: 'Link a Warranty' })).toBeInTheDocument();
    expect(api.list).toHaveBeenCalledWith({
      archived: false,
      sort: 'name',
      sortDir: 'asc',
      limit: LINK_WARRANTY_PAGE_SIZE,
    });
    expect(screen.getByRole('button', { name: 'Link Fridge' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Link Laptop' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Link Headphones' })).not.toBeInTheDocument();
    expect(screen.getByText('Bought D(2026-01-10) from Costco')).toBeInTheDocument();
  });

  it('says a warranty on another purchase moves here', async () => {
    await renderDialog();
    expect(screen.getAllByText('Linked to another purchase; linking moves it here.')).toHaveLength(1);
  });

  it('links an unlinked warranty to this transaction at once', async () => {
    const saved = makeWarranty({ id: 'free', transactionId: 'tx-1' });
    api.update.mockResolvedValue(saved);
    await renderDialog();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Link Fridge' }));
    });
    expect(api.update).toHaveBeenCalledWith('free', { transactionId: 'tx-1' });
    expect(onLinked).toHaveBeenCalledWith(saved);
  });

  it('moves a warranty off another purchase only after the reader confirms', async () => {
    const saved = makeWarranty({ id: 'elsewhere', transactionId: 'tx-1' });
    api.update.mockResolvedValue(saved);
    await renderDialog();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Link Laptop' }));
    });
    expect(api.update).not.toHaveBeenCalled();
    const confirm = screen.getByText(/"Laptop" is linked to another purchase/).closest('[role="dialog"]') as HTMLElement;
    await act(async () => {
      fireEvent.click(within(confirm).getByRole('button', { name: 'Move Here' }));
    });
    expect(api.update).toHaveBeenCalledWith('elsewhere', { transactionId: 'tx-1' });
    expect(onLinked).toHaveBeenCalledWith(saved);
  });

  it('leaves a warranty on its other purchase when the move is cancelled', async () => {
    await renderDialog();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Link Laptop' }));
    });
    const confirm = screen.getByText(/"Laptop" is linked to another purchase/).closest('[role="dialog"]') as HTMLElement;
    await act(async () => {
      fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    });
    expect(api.update).not.toHaveBeenCalled();
    expect(screen.queryByText(/"Laptop" is linked to another purchase/)).not.toBeInTheDocument();
  });

  it('asks for a search rather than saying none when a full page was all left out', async () => {
    api.list.mockResolvedValue(page([makeWarranty({ id: 'here', transactionId: 'tx-1' })], true));
    await renderDialog();
    expect(screen.queryByText('No other warranties to link. Add one instead.')).not.toBeInTheDocument();
    expect(screen.getByText(/Showing the first 50/)).toBeInTheDocument();
  });

  it('says why a refused link failed and keeps the choices', async () => {
    api.update.mockRejectedValue(new Error('nope'));
    await renderDialog();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Link Fridge' }));
    });
    expect(onLinked).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Link Fridge' })).toBeEnabled();
  });

  it('reports a failed read as an error with a retry, never as no warranties', async () => {
    api.list.mockRejectedValueOnce(new Error('down'));
    await renderDialog();
    expect(screen.getByText('The warranties could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText(/No other warranties/)).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    });
    expect(screen.getByRole('button', { name: 'Link Fridge' })).toBeInTheDocument();
  });

  it('says when there is nothing left to link', async () => {
    api.list.mockResolvedValue(page([makeWarranty({ id: 'here', transactionId: 'tx-1' })]));
    await renderDialog();
    expect(screen.getByText('No other warranties to link. Add one instead.')).toBeInTheDocument();
  });

  it('searches once the typed text has rested, and says when nothing matches', async () => {
    await renderDialog();
    api.list.mockResolvedValue(page([]));
    await act(async () => {
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'tv' } });
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, LINK_WARRANTY_SEARCH_DEBOUNCE_MS + 50));
    });
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'tv' }));
    expect(screen.getByText('No warranties match the search.')).toBeInTheDocument();
  });

  it('says a page was cut short', async () => {
    api.list.mockResolvedValue(page([makeWarranty()], true));
    await renderDialog();
    expect(screen.getByText(/Showing the first 50/)).toBeInTheDocument();
  });

  it('closes on Cancel', async () => {
    await renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });
});
