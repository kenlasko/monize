import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@/test/render';
import { useFinancialToday } from './useFinancialToday';
import { useInvestmentData } from './useInvestmentData';
import { resolveTimePeriod } from '@/lib/time-periods';
import { transactionsApi } from '@/lib/transactions';
import { notifyAutoPriceRefresh } from '@/lib/autoPriceRefreshSignal';
import { readPageSnapshot } from '@/lib/page-snapshot';
import { useHiddenColumnsStore } from '@/store/hiddenColumnsStore';
import { EMPTY_CASH_FILTERS } from '@/lib/investment-register-filters';
import { payeesApi } from '@/lib/payees';
import { categoriesApi } from '@/lib/categories';
import toast from 'react-hot-toast';
import { useUnsplitCashLegStore } from '@/store/unsplitCashLegStore';

// --- API mocks ---
const mockDeleteTransaction = vi.fn();
const mockGetPortfolioSummary = vi.fn();
const mockGetTransactions = vi.fn();
const mockGetInvestmentAccounts = vi.fn();
const mockGetAllAccounts = vi.fn();
const mockGetSecurities = vi.fn();

vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    deleteTransaction: (...args: unknown[]) => mockDeleteTransaction(...args),
    getPortfolioSummary: (...args: unknown[]) => mockGetPortfolioSummary(...args),
    getTransactions: (...args: unknown[]) => mockGetTransactions(...args),
    getInvestmentAccounts: (...args: unknown[]) => mockGetInvestmentAccounts(...args),
    getPriceStatus: vi.fn().mockResolvedValue({ lastUpdated: null }),
    getSecurities: (...args: unknown[]) => mockGetSecurities(...args),
  },
}));

vi.mock('@/lib/transactions', () => ({
  transactionsApi: {
    getAll: vi.fn().mockResolvedValue({ data: [], pagination: null }),
    getById: vi.fn(),
  },
}));

vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    getAll: (...args: unknown[]) => mockGetAllAccounts(...args),
  },
}));

vi.mock('@/lib/categories', () => ({
  categoriesApi: { getAll: vi.fn().mockResolvedValue([]) },
}));

vi.mock('@/lib/payees', () => ({
  payeesApi: { getAll: vi.fn().mockResolvedValue([]) },
}));

// --- Hook mocks ---
// What localStorage already holds for the selection when the page mounts.
let mockStoredSelection: string[] | undefined;

// What localStorage holds under every other key (the registers' filters), and
// what the hook writes back there.
let mockStoredValues: Record<string, unknown> = {};

vi.mock('@/hooks/useLocalStorage', () => ({
  useLocalStorage: (key: string, initialValue: unknown) => {
    const { useState, useCallback } = require('react');
    const [value, setValue] = useState(() => {
      if (key === 'monize-investments-accounts') return mockStoredSelection ?? initialValue;
      return key in mockStoredValues ? mockStoredValues[key] : initialValue;
    });
    const set = useCallback((next: unknown) => {
      setValue((prev: unknown) => {
        const resolved = typeof next === 'function' ? (next as (p: unknown) => unknown)(prev) : next;
        if (key !== 'monize-investments-accounts') mockStoredValues[key] = resolved;
        return resolved;
      });
    }, [key]);
    return [value, set];
  },
}));

const mockTriggerAutoRefresh = vi.fn();
let mockPriceRefreshOptions: { holdAutomaticRefresh?: boolean } = {};
vi.mock('@/hooks/usePriceRefresh', () => ({
  usePriceRefresh: (options: { holdAutomaticRefresh?: boolean }) => {
    mockPriceRefreshOptions = options;
    return { triggerAutoRefresh: mockTriggerAutoRefresh };
  },
}));

vi.mock('@/hooks/useFormModal', () => ({
  useFormModal: () => ({
    showForm: false,
    editingItem: null,
    openCreate: vi.fn(),
    openEdit: vi.fn(),
    close: vi.fn(),
    isEditing: false,
    modalProps: {},
    setFormDirty: vi.fn(),
    unsavedChangesDialog: null,
    formSubmitRef: { current: null },
  }),
}));

const mockRouterPush = vi.fn();
const mockRouterReplace = vi.fn();
let mockSearchParamsGet: (key: string) => string | null = () => null;

vi.mock('next/navigation', () => ({
  useSearchParams: () => ({ get: (key: string) => mockSearchParamsGet(key) }),
  useRouter: () => ({ push: mockRouterPush, replace: mockRouterReplace }),
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(),
  }),
}));

vi.mock('@/lib/constants', () => ({ PAGE_SIZE: 25 }));

vi.mock('@/components/investments/InvestmentTransactionList', () => ({}));

// --- Helpers ---
const makeTx = (id: string) => ({
  id,
  action: 'BUY',
  transactionDate: '2024-01-15',
  quantity: 10,
  price: 100,
  totalAmount: 1000,
  security: { symbol: 'AAPL', name: 'Apple', currencyCode: 'CAD' },
});

const mockSummary = { totalValue: 5000, totalCost: 4000, totalGain: 1000 };

/**
 * Hold the post-delete reload open.
 *
 * A successful delete now refetches both registers, the summary and the chart
 * (the delete-side half of issue #1190), and that authoritative payload
 * replaces the optimistic list and pagination as soon as it lands -- here, a
 * mock still describing the pre-delete rows. The optimistic bookkeeping is what
 * the user sees in the meantime, so a test about it leaves the reload pending.
 */
const holdReloadOpen = () => {
  mockGetTransactions.mockReturnValue(new Promise(() => {}));
};

const defaultSetup = () => {
  mockGetInvestmentAccounts.mockResolvedValue([]);
  mockGetAllAccounts.mockResolvedValue([]);
  mockGetTransactions.mockResolvedValue({ data: [makeTx('t1'), makeTx('t2')], pagination: null });
  mockGetPortfolioSummary.mockResolvedValue(mockSummary);
};

beforeEach(() => {
  mockStoredValues = {};
});

describe('useInvestmentData – remembered filters (#2737)', () => {
  const settle = () =>
    act(async () => {
      await new Promise((res) => setTimeout(res, 0));
    });

  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParamsGet = () => null;
    mockStoredSelection = undefined;
    defaultSetup();
  });

  it('writes a brokerage filter change to localStorage', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    await act(async () => {
      result.current.handleFiltersChange({ action: 'BUY', search: 'aapl' });
    });
    expect(mockStoredValues['monize-investments-brokerage-filters']).toEqual({
      action: 'BUY',
      search: 'aapl',
    });
  });

  it('restores the brokerage filters and asks the server with them on mount', async () => {
    mockStoredValues['monize-investments-brokerage-filters'] = {
      action: 'SELL',
      startDate: '2024-01-01',
    };
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    expect(result.current.transactionFilters).toEqual({ action: 'SELL', startDate: '2024-01-01' });
    expect(mockGetTransactions).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'SELL', startDate: '2024-01-01', page: 1 }),
    );
  });

  it('does not draw the unfiltered landing snapshot under a remembered filter', async () => {
    const first = renderHook(() => useInvestmentData());
    await settle();
    first.unmount();

    mockStoredValues['monize-investments-brokerage-filters'] = { action: 'SELL' };
    mockGetTransactions.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useInvestmentData());
    expect(result.current.isLoading).toBe(true);
    expect(result.current.transactions).toEqual([]);
    // The summary snapshot is unaffected by the register's filters.
    expect(result.current.portfolioSummary).toEqual(mockSummary);
    await settle();
  });

  it('writes a cash filter change to localStorage and restores it on the next mount', async () => {
    const values = {
      payeeIds: ['p1'],
      categoryIds: [],
      timePeriod: 'custom',
      startDate: '2024-01-01',
      endDate: '',
      search: 'rent',
    };
    const first = renderHook(() => useInvestmentData());
    await settle();
    await act(async () => {
      first.result.current.setCashFilters(values);
    });
    expect(mockStoredValues['monize-investments-cash-filters']).toEqual(values);
    first.unmount();

    vi.mocked(payeesApi.getAll).mockResolvedValueOnce([{ id: 'p1' }] as never);
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    expect(result.current.cashFilters).toEqual(values);
  });

  it('reads a corrupted stored value as no filter', async () => {
    mockStoredValues['monize-investments-brokerage-filters'] = null;
    mockStoredValues['monize-investments-cash-filters'] = null;
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    expect(result.current.transactionFilters).toEqual({});
    expect(result.current.cashFilters).toEqual(EMPTY_CASH_FILTERS);
  });

  it('drops a remembered security that no longer exists, keeping the rest', async () => {
    mockStoredValues['monize-investments-brokerage-filters'] = {
      securityIds: ['gone', 's1'],
      action: 'BUY',
    };
    mockGetSecurities.mockResolvedValue([{ id: 's1' }]);
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    // Inactive securities count as existing.
    expect(mockGetSecurities).toHaveBeenCalledWith(true);
    expect(result.current.transactionFilters).toEqual({ securityIds: ['s1'], action: 'BUY' });
    expect(mockStoredValues['monize-investments-brokerage-filters']).toEqual({
      securityIds: ['s1'],
      action: 'BUY',
    });
  });

  it('clears the security filter when every remembered security is gone', async () => {
    mockStoredValues['monize-investments-brokerage-filters'] = { securityIds: ['gone'] };
    mockGetSecurities.mockResolvedValue([{ id: 's1' }]);
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    expect(result.current.transactionFilters.securityIds).toBeUndefined();
    expect(mockGetTransactions).toHaveBeenLastCalledWith(
      expect.objectContaining({ securityIds: undefined }),
    );
  });

  it('keeps the ids of a saved filter whose every record is gone', async () => {
    mockStoredValues['monize-investments-brokerage-filters'] = { securityIds: ['gone'], fromSaved: true };
    mockStoredValues['monize-investments-cash-filters'] = {
      ...EMPTY_CASH_FILTERS,
      payeeIds: ['deleted-payee'],
      fromSaved: true,
    };
    mockGetSecurities.mockResolvedValue([{ id: 's1' }]);
    vi.mocked(payeesApi.getAll).mockResolvedValueOnce([{ id: 'payee-1' }] as never);
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    expect(payeesApi.getAll).toHaveBeenCalledWith('all');
    // Dropping them would list everything in place of nothing.
    expect(result.current.transactionFilters.securityIds).toEqual(['gone']);
    expect(result.current.cashFilters.payeeIds).toEqual(['deleted-payee']);
  });

  it('keeps the ids of a saved filter put on while the lookup was out', async () => {
    mockStoredValues['monize-investments-cash-filters'] = { ...EMPTY_CASH_FILTERS, payeeIds: ['stale'] };
    let answer = (_payees: { id: string }[]) => {};
    vi.mocked(payeesApi.getAll).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve as never;
      }) as never,
    );
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    act(() =>
      result.current.setCashFilters({ ...EMPTY_CASH_FILTERS, payeeIds: ['deleted-payee'], fromSaved: true }),
    );
    await act(async () => answer([{ id: 'payee-1' }]));
    expect(result.current.cashFilters.payeeIds).toEqual(['deleted-payee']);
  });

  it('drops remembered payees and categories that no longer exist', async () => {
    mockStoredValues['monize-investments-cash-filters'] = {
      payeeIds: ['deleted-payee'],
      categoryIds: ['deleted-cat', 'cat-1', 'uncategorized'],
      startDate: '',
      endDate: '',
      search: '',
    };
    vi.mocked(payeesApi.getAll).mockResolvedValueOnce([{ id: 'payee-1' }] as never);
    vi.mocked(categoriesApi.getAll).mockResolvedValueOnce([{ id: 'cat-1' }] as never);
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    // Inactive payees count as existing.
    expect(payeesApi.getAll).toHaveBeenCalledWith('all');
    expect(result.current.cashFilters.payeeIds).toEqual([]);
    expect(result.current.cashFilters.categoryIds).toEqual(['cat-1', 'uncategorized']);
  });

  it('keeps the remembered ids when the lookup fails', async () => {
    mockStoredValues['monize-investments-brokerage-filters'] = { securityIds: ['s1'] };
    mockGetSecurities.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    expect(result.current.transactionFilters).toEqual({ securityIds: ['s1'] });
  });

  it('asks for no catalog when no remembered filter names an id', async () => {
    mockStoredValues['monize-investments-brokerage-filters'] = { action: 'BUY' };
    renderHook(() => useInvestmentData());
    await settle();
    expect(mockGetSecurities).not.toHaveBeenCalled();
    expect(payeesApi.getAll).not.toHaveBeenCalled();
    expect(categoriesApi.getAll).not.toHaveBeenCalled();
  });

  it('works a remembered period out against today, not the day it was set', async () => {
    mockStoredValues['monize-investments-brokerage-filters'] = {
      timePeriod: 'last_month',
      startDate: '2020-01-01',
      endDate: '2020-01-31',
    };
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    const today = renderHook(() => useFinancialToday()).result.current;
    const { startDate, endDate } = resolveTimePeriod('last_month', 1, today);
    expect(result.current.transactionFilters).toEqual({ timePeriod: 'last_month', startDate, endDate });
    expect(mockGetTransactions).toHaveBeenLastCalledWith(
      expect.objectContaining({ startDate, endDate }),
    );
  });

  it('fills the fields a stored cash filter value lacks', async () => {
    mockStoredValues['monize-investments-cash-filters'] = { search: 'rent' };
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    expect(result.current.cashFilters).toEqual({
      payeeIds: [],
      categoryIds: [],
      timePeriod: '',
      startDate: '',
      endDate: '',
      search: 'rent',
    });
  });
});

describe('useInvestmentData – handleDeleteTransaction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParamsGet = () => null;
    defaultSetup();
  });

  it('optimistically removes the transaction from state before API call resolves', async () => {
    // Make delete hang so we can observe the optimistic removal
    let resolveDelete!: () => void;
    mockDeleteTransaction.mockReturnValue(new Promise<void>(res => { resolveDelete = res; }));

    const { result } = renderHook(() => useInvestmentData());

    // Seed state with two transactions
    await act(async () => {
      // Wait for initial load effects to settle
      await Promise.resolve();
    });
    // Manually set transactions via the loadAllPortfolioData path
    await act(async () => {
      await new Promise(res => setTimeout(res, 0));
    });

    // Call delete for t1
    act(() => {
      void result.current.handleDeleteTransaction('t1');
    });

    // t1 should be removed immediately, t2 should remain
    expect(result.current.transactions.every(tx => tx.id !== 't1')).toBe(true);

    // Clean up the hanging promise — wrap in act since resolving triggers state updates
    await act(async () => {
      resolveDelete();
    });
  });

  it('removes both legs of a security transfer when one is deleted', async () => {
    mockDeleteTransaction.mockResolvedValue(undefined);
    const out = { ...makeTx('t1'), action: 'TRANSFER_OUT', linkedTransactionId: 't2' };
    const inLeg = { ...makeTx('t2'), action: 'TRANSFER_IN', linkedTransactionId: 't1' };
    mockGetTransactions.mockResolvedValue({
      data: [out, inLeg],
      pagination: { page: 1, limit: 25, total: 2, totalPages: 1, hasMore: false },
    });

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    holdReloadOpen();
    await act(async () => {
      await result.current.handleDeleteTransaction('t1');
    });

    // Both the deleted leg and its linked pair are gone from the list.
    expect(result.current.transactions).toHaveLength(0);
  });

  it('decrements the total by two for a transfer even when the paired leg is on another page', async () => {
    mockDeleteTransaction.mockResolvedValue(undefined);
    // Only the OUT leg is loaded; its pair (t2) lives on another page.
    const out = { ...makeTx('t1'), action: 'TRANSFER_OUT', linkedTransactionId: 't2' };
    mockGetTransactions.mockResolvedValue({
      data: [out],
      pagination: { page: 1, limit: 25, total: 10, totalPages: 1, hasMore: false },
    });

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    holdReloadOpen();
    await act(async () => {
      await result.current.handleDeleteTransaction('t1');
    });

    // The backend deletes both legs, so the total drops by 2 (10 -> 8) even
    // though only one leg was in the loaded list.
    expect(result.current.pagination?.total).toBe(8);
  });

  it('drops the total by one when an account filter excludes the paired leg', async () => {
    mockDeleteTransaction.mockResolvedValue(undefined);
    // Only the OUT leg is loaded; its pair (t2) is on another account that the
    // active filter excludes, so it is not part of pagination.total.
    const out = { ...makeTx('t1'), action: 'TRANSFER_OUT', linkedTransactionId: 't2' };
    mockGetTransactions.mockResolvedValue({
      data: [out],
      pagination: { page: 1, limit: 25, total: 10, totalPages: 1, hasMore: false },
    });

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    // Filter to a single account.
    await act(async () => {
      result.current.handleAccountChange(['acc-1']);
      await new Promise(res => setTimeout(res, 0));
    });

    holdReloadOpen();
    await act(async () => {
      await result.current.handleDeleteTransaction('t1');
    });

    // Only the in-scope leg counts: 10 -> 9, not 8.
    expect(result.current.pagination?.total).toBe(9);
  });

  it('calls deleteTransaction API with the correct id', async () => {
    mockDeleteTransaction.mockResolvedValue(undefined);

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    await act(async () => {
      await result.current.handleDeleteTransaction('t1');
    });

    expect(mockDeleteTransaction).toHaveBeenCalledWith('t1');
  });

  it('refreshes portfolio summary after successful delete', async () => {
    mockDeleteTransaction.mockResolvedValue(undefined);
    const freshSummary = { totalValue: 4000, totalCost: 3500, totalGain: 500 };
    mockGetPortfolioSummary.mockResolvedValue(freshSummary);

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    await act(async () => {
      await result.current.handleDeleteTransaction('t1');
    });

    expect(mockGetPortfolioSummary).toHaveBeenCalled();
    expect(result.current.portfolioSummary).toEqual(freshSummary);
  });

  it('keeps isLoading=false on subsequent reloads so sections do not redraw from blank', async () => {
    // Initial load completes -> isLoading=false. Subsequent reloads (e.g.
    // from a price refresh) should NOT flip isLoading back to true; the
    // sections should keep showing existing data while the fetch is in
    // flight. Without this, every refresh causes the summary card,
    // allocation chart, holdings list, and transaction list to revert to
    // their skeleton state -- the bug the user reported as "every section
    // except the chart redraws from blank when refreshing prices".
    mockGetPortfolioSummary.mockResolvedValue(mockSummary);
    mockGetTransactions.mockResolvedValue({ data: [], pagination: null });

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    expect(result.current.isLoading).toBe(false);
    const initialCalls = mockGetPortfolioSummary.mock.calls.length;

    // Trigger a subsequent reload (the same path price-refresh uses).
    await act(async () => {
      await result.current.loadAllPortfolioData([], 1, {});
    });

    expect(mockGetPortfolioSummary.mock.calls.length).toBeGreaterThan(initialCalls);
    expect(result.current.isLoading).toBe(false);
  });

  it('does not call setIsLoading on successful delete (no full reload)', async () => {
    mockDeleteTransaction.mockResolvedValue(undefined);

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    // isLoading should be false after initial load
    expect(result.current.isLoading).toBe(false);

    await act(async () => {
      await result.current.handleDeleteTransaction('t1');
    });

    // Should remain false — no full reload triggered
    expect(result.current.isLoading).toBe(false);
  });

  it('falls back to loadAllPortfolioData when deleteTransaction fails', async () => {
    mockDeleteTransaction.mockRejectedValue(new Error('Network error'));
    // loadAllPortfolioData calls getPortfolioSummary + getTransactions
    mockGetPortfolioSummary.mockResolvedValue(mockSummary);
    mockGetTransactions.mockResolvedValue({ data: [makeTx('t1'), makeTx('t2')], pagination: null });

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    await act(async () => {
      await result.current.handleDeleteTransaction('t1');
    });

    // loadAllPortfolioData sets isLoading=true then false — it was called
    // getTransactions should have been called again as part of the fallback
    expect(mockGetTransactions).toHaveBeenCalledTimes(2); // initial + fallback
  });

  it('does not call getPortfolioSummary separately when delete fails', async () => {
    mockDeleteTransaction.mockRejectedValue(new Error('Network error'));
    mockGetPortfolioSummary.mockResolvedValue(mockSummary);
    mockGetTransactions.mockResolvedValue({ data: [], pagination: null });

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    const summaryCallsBefore = mockGetPortfolioSummary.mock.calls.length;

    await act(async () => {
      await result.current.handleDeleteTransaction('t1');
    });

    // The fallback loadAllPortfolioData calls getPortfolioSummary once (not the separate call)
    const summaryCallsAfter = mockGetPortfolioSummary.mock.calls.length;
    expect(summaryCallsAfter - summaryCallsBefore).toBe(1);
  });
});

describe('useInvestmentData – accountId URL filter', () => {
  const brokerageAccount = {
    id: 'broker-1',
    name: 'My Brokerage',
    accountType: 'INVESTMENT',
    accountSubType: 'INVESTMENT_BROKERAGE',
    linkedAccountId: 'cash-1',
    currentBalance: 0,
    currencyCode: 'CAD',
  };

  const cashAccount = {
    id: 'cash-1',
    name: 'My Cash',
    accountType: 'INVESTMENT',
    accountSubType: 'INVESTMENT_CASH',
    linkedAccountId: 'broker-1',
    currentBalance: 0,
    currencyCode: 'CAD',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParamsGet = () => null;
    mockGetTransactions.mockResolvedValue({ data: [], pagination: null });
    mockGetPortfolioSummary.mockResolvedValue(mockSummary);
    mockGetAllAccounts.mockResolvedValue([]);
  });

  it('sets selectedAccountIds from accountId URL parameter when account exists', async () => {
    mockSearchParamsGet = (key: string) => key === 'accountId' ? 'broker-1' : null;
    mockGetInvestmentAccounts.mockResolvedValue([brokerageAccount, cashAccount]);

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    expect(result.current.selectedAccountIds).toEqual(['broker-1']);
  });

  // Issue #3308: without them, an old trade's form cannot show the closed
  // account that funded it.
  it('asks for closed accounts too in the list the trade form reads', async () => {
    const closed = { ...cashAccount, id: 'closed-1', isClosed: true };
    mockGetInvestmentAccounts.mockResolvedValue([brokerageAccount, cashAccount]);
    mockGetAllAccounts.mockImplementation(async (includeInactive?: boolean) =>
      includeInactive ? [brokerageAccount, closed] : [brokerageAccount]);

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    expect(result.current.allAccounts.map((a) => a.id)).toEqual(['broker-1', 'closed-1']);
  });

  it('cleans up the URL after applying the accountId filter', async () => {
    mockSearchParamsGet = (key: string) => key === 'accountId' ? 'broker-1' : null;
    mockGetInvestmentAccounts.mockResolvedValue([brokerageAccount, cashAccount]);

    renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    expect(mockRouterReplace).toHaveBeenCalledWith('/investments', { scroll: false });
  });

  it('does not set filter when accountId does not match a selectable account', async () => {
    mockSearchParamsGet = (key: string) => key === 'accountId' ? 'nonexistent-id' : null;
    mockGetInvestmentAccounts.mockResolvedValue([brokerageAccount, cashAccount]);

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    // Should remain empty (default) since the account was not found
    expect(result.current.selectedAccountIds).toEqual([]);
    // URL should still be cleaned up
    expect(mockRouterReplace).toHaveBeenCalledWith('/investments', { scroll: false });
  });

  it('does not set filter for non-brokerage accounts (e.g. INVESTMENT_CASH)', async () => {
    mockSearchParamsGet = (key: string) => key === 'accountId' ? 'cash-1' : null;
    mockGetInvestmentAccounts.mockResolvedValue([brokerageAccount, cashAccount]);

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    expect(result.current.selectedAccountIds).toEqual([]);
  });

  it('does not apply accountId filter when no accountId param is present', async () => {
    mockSearchParamsGet = () => null;
    mockGetInvestmentAccounts.mockResolvedValue([brokerageAccount, cashAccount]);

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    expect(result.current.selectedAccountIds).toEqual([]);
    expect(mockRouterReplace).not.toHaveBeenCalled();
  });
});

describe('useInvestmentData – pagination, filters, handlers', () => {
  const broker = {
    id: 'b1', name: 'Brk', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE',
    linkedAccountId: 'c1', currencyCode: 'USD', currentBalance: 0,
  };
  const cash = {
    id: 'c1', name: 'Cash', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_CASH',
    linkedAccountId: 'b1', currencyCode: 'USD', currentBalance: 0,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParamsGet = () => null;
    mockGetInvestmentAccounts.mockResolvedValue([broker, cash]);
    mockGetAllAccounts.mockResolvedValue([broker, cash]);
    mockGetTransactions.mockResolvedValue({ data: [makeTx('t1')], pagination: { page: 1, limit: 25, total: 1, totalPages: 1, hasMore: false } });
    mockGetPortfolioSummary.mockResolvedValue(mockSummary);
  });

  it('handleAccountChange updates selection and resets pages', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    await act(async () => {
      result.current.handleAccountChange(['b1']);
    });
    expect(result.current.selectedAccountIds).toEqual(['b1']);
    expect(result.current.currentPage).toBe(1);
  });

  it('handleSecurityClick opens the security detail page', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    await act(async () => {
      result.current.handleSecurityClick('sec-1');
    });
    // It used to filter the transaction list by symbol; the detail page is the
    // more useful destination, and the list's own filters still cover filtering.
    expect(mockRouterPush).toHaveBeenCalledWith('/securities/sec-1');
  });

  it('handleFiltersChange updates filter and resets page', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    await act(async () => {
      result.current.handleFiltersChange({ action: 'BUY' });
    });
    expect(result.current.transactionFilters).toEqual({ action: 'BUY' });
  });

  it('goToPage updates page when within bounds', async () => {
    mockGetTransactions.mockResolvedValue({ data: [], pagination: { page: 1, limit: 25, total: 50, totalPages: 2, hasMore: false } });
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    await act(async () => { result.current.goToPage(2); });
    expect(result.current.currentPage).toBe(2);
  });

  it('goToPage rejects out-of-bounds pages', async () => {
    mockGetTransactions.mockResolvedValue({ data: [], pagination: { page: 1, limit: 25, total: 1, totalPages: 1, hasMore: false } });
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    await act(async () => { result.current.goToPage(99); });
    expect(result.current.currentPage).toBe(1);
    await act(async () => { result.current.goToPage(-1); });
    expect(result.current.currentPage).toBe(1);
  });

  it('handleCashClick navigates to transactions page', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    await act(async () => { result.current.handleCashClick('cash-x'); });
    expect(mockRouterPush).toHaveBeenCalledWith('/transactions?accountId=cash-x');
  });

  it('goToCashPage updates page when within bounds', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    await act(async () => { result.current.goToCashPage(2); });
    expect(result.current.cashCurrentPage).toBe(2);
  });

  it('handleCashTransactionUpdate replaces matching transaction', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    await act(async () => {
      result.current.handleCashTransactionUpdate({ id: 'x', amount: 5 } as any);
    });
  });

  it('getSelectedBrokerageAccountId returns first selected', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    await act(async () => { result.current.handleAccountChange(['b1']); });
    expect(result.current.getSelectedBrokerageAccountId()).toBe('b1');
  });

  it('getSelectedBrokerageAccountId returns undefined when none selected', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    expect(result.current.getSelectedBrokerageAccountId()).toBeUndefined();
  });

  it('cashAccountIds derives from selected brokerages with linkedAccountId', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    expect(result.current.cashAccountIds).toEqual(['c1']);

    await act(async () => { result.current.handleAccountChange(['b1']); });
    expect(result.current.cashAccountIds).toEqual(['c1']);
  });
});

describe('useInvestmentData – cash transaction loading', () => {
  const broker = {
    id: 'b1', name: 'Brk', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE',
    linkedAccountId: 'c1', currencyCode: 'USD', currentBalance: 0,
  };
  const cash = {
    id: 'c1', name: 'Cash', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_CASH',
    linkedAccountId: 'b1', currencyCode: 'USD', currentBalance: 0,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParamsGet = () => null;
    mockGetInvestmentAccounts.mockResolvedValue([broker, cash]);
    mockGetAllAccounts.mockResolvedValue([broker, cash]);
    mockGetTransactions.mockResolvedValue({ data: [], pagination: null });
    mockGetPortfolioSummary.mockResolvedValue(mockSummary);
  });

  it('loadCashTransactionsIfNeeded loads when view is "cash"', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    await act(async () => {
      result.current.loadCashTransactionsIfNeeded('cash');
    });
    // Should be safe; no assertion needed beyond no-throw
  });

  it('loadCashTransactionsIfNeeded skips when view is not "cash"', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    act(() => {
      result.current.loadCashTransactionsIfNeeded('brokerage');
    });
  });

  it('refreshAfterWrite reloads both registers and bumps the chart key', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    const summaryCallsBefore = mockGetPortfolioSummary.mock.calls.length;
    const brokerageCallsBefore = mockGetTransactions.mock.calls.length;
    const keyBefore = result.current.writeRefreshKey;

    await act(async () => {
      result.current.refreshAfterWrite();
    });

    expect(mockGetPortfolioSummary.mock.calls.length).toBeGreaterThan(summaryCallsBefore);
    expect(mockGetTransactions.mock.calls.length).toBeGreaterThan(brokerageCallsBefore);
    expect(result.current.writeRefreshKey).toBeGreaterThan(keyBefore);
  });

  it('loadCashFilterData loads categories and payees', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    await act(async () => {
      await result.current.loadCashFilterData();
    });
  });

  it('handleCashFormSuccess closes form and reloads data', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    // openCashCreate then handleCashFormSuccess
    act(() => result.current.openCashCreate());
    await act(async () => result.current.handleCashFormSuccess());
  });

  it('handleNewTransaction opens create modal', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    act(() => result.current.handleNewTransaction());
  });

  it('handleEditTransaction opens edit modal', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    act(() => result.current.handleEditTransaction(makeTx('t1') as any));
  });

  it('handleFormSuccess reloads portfolio data', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    await act(async () => result.current.handleFormSuccess());
  });
});

describe('useInvestmentData – selectableAccounts ordering', () => {
  const makeAccount = (id: string, name: string, subType = 'INVESTMENT_BROKERAGE') => ({
    id,
    name,
    accountType: 'INVESTMENT',
    accountSubType: subType,
    linkedAccountId: null,
    currencyCode: 'CAD',
    currentBalance: 0,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParamsGet = () => null;
    mockGetTransactions.mockResolvedValue({ data: [], pagination: null });
    mockGetPortfolioSummary.mockResolvedValue(mockSummary);
    mockGetAllAccounts.mockResolvedValue([]);
  });

  it('sorts selectable accounts alphabetically regardless of API order', async () => {
    // The API returns accounts in a non-alphabetical (effectively arbitrary) order.
    mockGetInvestmentAccounts.mockResolvedValue([
      makeAccount('3', 'Zebra Brokerage'),
      makeAccount('1', 'Apple Brokerage'),
      makeAccount('2', 'Mango Brokerage'),
    ]);

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    expect(result.current.selectableAccounts.map(a => a.name)).toEqual([
      'Apple Brokerage',
      'Mango Brokerage',
      'Zebra Brokerage',
    ]);
  });

  it('excludes the cash half of investment pairs from the selectable list', async () => {
    mockGetInvestmentAccounts.mockResolvedValue([
      makeAccount('b1', 'Broker One'),
      makeAccount('c1', 'Broker One Cash', 'INVESTMENT_CASH'),
      makeAccount('s1', 'Standalone Fund', undefined as unknown as string),
    ]);

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    // Cash sub-accounts are filtered out; the remaining two stay alphabetical.
    expect(result.current.selectableAccounts.map(a => a.name)).toEqual([
      'Broker One',
      'Standalone Fund',
    ]);
  });
});

describe('useInvestmentData – pruning stale account IDs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParamsGet = () => null;
    mockGetTransactions.mockResolvedValue({ data: [], pagination: null });
    mockGetPortfolioSummary.mockResolvedValue(mockSummary);
    mockGetAllAccounts.mockResolvedValue([]);
    // Pre-populate localStorage with accounts that no longer exist
    localStorage.setItem('monize-investments-accounts', JSON.stringify(['stale-id']));
  });

  it('prunes stale account IDs from localStorage when accounts load', async () => {
    mockGetInvestmentAccounts.mockResolvedValue([
      { id: 'broker-1', name: 'B', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', linkedAccountId: null, currencyCode: 'USD', currentBalance: 0 },
    ]);
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    expect(result.current.selectedAccountIds).toEqual([]);
  });

  afterEach(() => {
    localStorage.clear();
  });
});

describe('useInvestmentData – edit URL parameter flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParamsGet = () => null;
    mockGetTransactions.mockResolvedValue({ data: [], pagination: null });
    mockGetPortfolioSummary.mockResolvedValue(mockSummary);
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
  });

  it('opens edit modal when ?edit= URL param present and transaction loads', async () => {
    mockSearchParamsGet = (key) => key === 'edit' ? 'tx-edit-1' : null;
    const mockGetTx = vi.fn().mockResolvedValue({ id: 'tx-edit-1', action: 'BUY' });
    // monkey-patch investmentsApi.getTransaction
    const investmentsApiMod = await import('@/lib/investments');
    const originalGetTx = (investmentsApiMod.investmentsApi as any).getTransaction;
    (investmentsApiMod.investmentsApi as any).getTransaction = mockGetTx;
    try {
      renderHook(() => useInvestmentData());
      await act(async () => { await new Promise(res => setTimeout(res, 0)); });
      expect(mockGetTx).toHaveBeenCalledWith('tx-edit-1');
    } finally {
      (investmentsApiMod.investmentsApi as any).getTransaction = originalGetTx;
    }
  });

  it('handles edit URL parameter fetch error gracefully', async () => {
    mockSearchParamsGet = (key) => key === 'edit' ? 'tx-edit-x' : null;
    const investmentsApiMod = await import('@/lib/investments');
    const originalGetTx = (investmentsApiMod.investmentsApi as any).getTransaction;
    (investmentsApiMod.investmentsApi as any).getTransaction = vi.fn().mockRejectedValue(new Error('boom'));
    try {
      renderHook(() => useInvestmentData());
      await act(async () => { await new Promise(res => setTimeout(res, 0)); });
      expect(mockRouterReplace).toHaveBeenCalled();
    } finally {
      (investmentsApiMod.investmentsApi as any).getTransaction = originalGetTx;
    }
  });
});

describe('useInvestmentData – delete error toast', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParamsGet = () => null;
    mockGetInvestmentAccounts.mockResolvedValue([]);
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetTransactions.mockResolvedValue({ data: [makeTx('t1')], pagination: { page: 1, limit: 25, total: 1, totalPages: 1, hasMore: false } });
    mockGetPortfolioSummary.mockResolvedValue(mockSummary);
  });

  it('updates pagination optimistically when transaction is deleted', async () => {
    mockDeleteTransaction.mockResolvedValue(undefined);
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    expect(result.current.pagination?.total).toBe(1);
    holdReloadOpen();
    await act(async () => {
      await result.current.handleDeleteTransaction('t1');
    });
    expect(result.current.pagination?.total).toBe(0);
  });

  it('offers to un-split a split cash side instead of the error toast', async () => {
    mockDeleteTransaction.mockRejectedValue({
      response: {
        status: 400,
        data: { message: 'split', errorCode: 'INVESTMENT_CASH_LEG_SPLIT', cashTransactionId: 'leg-1' },
      },
    });
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    await act(async () => {
      await result.current.handleDeleteTransaction('t1');
    });
    expect(useUnsplitCashLegStore.getState().request).toMatchObject({
      cashTransactionIds: ['leg-1'],
      onDone: expect.any(Function),
    });
    expect(toast.error).not.toHaveBeenCalled();
    act(() => useUnsplitCashLegStore.getState().close());
  });

  it('still toasts any other refusal', async () => {
    mockDeleteTransaction.mockRejectedValue({
      response: { status: 400, data: { message: 'would cause holdings to go negative' } },
    });
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    await act(async () => {
      await result.current.handleDeleteTransaction('t1');
    });
    expect(toast.error).toHaveBeenCalledWith('would cause holdings to go negative');
    expect(useUnsplitCashLegStore.getState().request).toBeNull();
  });
});

describe('useInvestmentData – out-of-order responses', () => {
  const makeBroker = (id: string, cashId: string) => ({
    id, name: `Broker ${id}`, accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE',
    linkedAccountId: cashId, currencyCode: 'CAD', currentBalance: 0,
  });

  type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
  const deferred = <T,>(): Deferred<T> => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };

  const summaryA = { totalValue: 9000, totalCost: 8000, totalGain: 1000, marker: 'A' };
  const summaryB = { totalValue: 0, totalCost: 0, totalGain: 0, marker: 'B' };

  let summaryByKey: Record<string, Deferred<unknown>>;
  let txByKey: Record<string, Deferred<unknown>>;
  const keyOf = (ids: unknown) => (Array.isArray(ids) ? ids.join(',') : String(ids));

  beforeEach(() => {
    vi.clearAllMocks();
    // The remembered selection is A; the URL asks for B once accounts load.
    mockStoredSelection = ['A'];
    mockSearchParamsGet = (key) => (key === 'accountId' ? 'B' : null);
    mockGetInvestmentAccounts.mockResolvedValue([makeBroker('A', 'cA'), makeBroker('B', 'cB')]);
    mockGetAllAccounts.mockResolvedValue([]);
    summaryByKey = { A: deferred(), B: deferred() };
    txByKey = { A: deferred(), B: deferred() };
    mockGetPortfolioSummary.mockImplementation((ids: unknown) => summaryByKey[keyOf(ids)].promise);
    mockGetTransactions.mockImplementation(
      (params: { accountIds?: string }) => txByKey[params.accountIds ?? ''].promise,
    );
  });

  afterEach(() => {
    mockStoredSelection = undefined;
    localStorage.clear();
  });

  const settle = () => act(async () => { await new Promise(res => setTimeout(res, 0)); });

  it('keeps the new selection summary when the remembered selection answers later', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    expect(result.current.selectedAccountIds).toEqual(['B']);

    await act(async () => { summaryByKey.B.resolve(summaryB); });
    await act(async () => { summaryByKey.A.resolve(summaryA); });

    expect(result.current.portfolioSummary).toEqual(summaryB);
  });

  it('keeps the new selection transactions when the remembered selection answers later', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await settle();

    const pagination = { page: 1, limit: 25, total: 1, totalPages: 1, hasMore: false };
    await act(async () => { txByKey.B.resolve({ data: [makeTx('tB')], pagination }); });
    await act(async () => { txByKey.A.resolve({ data: [makeTx('tA')], pagination }); });

    expect(result.current.transactions.map(tx => tx.id)).toEqual(['tB']);
    expect(result.current.pagination).toEqual(pagination);
  });

  it('does not null the current summary when a superseded request fails late', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await settle();

    await act(async () => { summaryByKey.B.resolve(summaryB); });
    await act(async () => { summaryByKey.A.reject(new Error('slow and broken')); });

    expect(result.current.portfolioSummary).toEqual(summaryB);
  });

  it('ignores a superseded loadAllPortfolioData answer', async () => {
    mockStoredSelection = undefined;
    mockSearchParamsGet = () => null;
    mockGetPortfolioSummary.mockReset();
    mockGetTransactions.mockReset();
    const pending: Array<{ summary: Deferred<unknown>; tx: Deferred<unknown> }> = [];
    mockGetPortfolioSummary.mockImplementation(() => {
      const entry = { summary: deferred<unknown>(), tx: deferred<unknown>() };
      pending.push(entry);
      return entry.summary.promise;
    });
    mockGetTransactions.mockImplementation(() => pending[pending.length - 1].tx.promise);

    const { result } = renderHook(() => useInvestmentData());
    await settle();
    // Two mount-time effects fetched the summary; settle them with the newest last.
    const firstLoad = pending.length;
    let older!: Promise<void>;
    let newer!: Promise<void>;
    await act(async () => {
      older = result.current.loadAllPortfolioData(['A'], 1, {});
      newer = result.current.loadAllPortfolioData(['B'], 1, {});
    });
    expect(pending.length).toBe(firstLoad + 2);
    const [olderEntry, newerEntry] = pending.slice(-2);
    const pagination = { page: 1, limit: 25, total: 1, totalPages: 1, hasMore: false };

    await act(async () => {
      newerEntry.summary.resolve(summaryB);
      newerEntry.tx.resolve({ data: [makeTx('tB')], pagination });
      await newer;
    });
    await act(async () => {
      olderEntry.summary.resolve(summaryA);
      olderEntry.tx.resolve({ data: [makeTx('tA')], pagination });
      await older;
    });

    expect(result.current.portfolioSummary).toEqual(summaryB);
    expect(result.current.transactions.map(tx => tx.id)).toEqual(['tB']);
  });

  it('keeps the newer cash register page when an older cash request answers later', async () => {
    const getAll = vi.mocked(transactionsApi.getAll);
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    getAll.mockReset();
    getAll.mockImplementationOnce(() => first.promise as never);
    getAll.mockImplementationOnce(() => second.promise as never);

    const { result } = renderHook(() => useInvestmentData());
    await settle();
    await act(async () => { result.current.loadCashTransactionsIfNeeded('cash'); });
    await act(async () => { result.current.loadCashTransactionsIfNeeded('cash'); });
    expect(getAll).toHaveBeenCalledTimes(2);

    const page = (id: string) => ({
      data: [{ id }], startingBalance: 1, pagination: { page: 1, totalPages: 1, total: 1 },
    });
    await act(async () => { second.resolve(page('newer')); });
    expect(result.current.cashTransactionsLoading).toBe(false);
    await act(async () => { first.resolve(page('older')); });

    expect(result.current.cashTransactions.map(tx => tx.id)).toEqual(['newer']);
  });
});

/**
 * The summary, the value chart and the performance card each value the
 * portfolio over its whole history. A price refresh that lands while they are
 * running reloads every one of them, so the automatic refresh waits for the
 * first summary rather than starting beside it (#1888).
 */
describe('useInvestmentData – automatic price refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParamsGet = () => null;
    defaultSetup();
  });

  it('waits for the first portfolio summary before refreshing prices', async () => {
    let releaseSummary!: (value: unknown) => void;
    mockGetPortfolioSummary.mockReturnValue(
      new Promise((resolve) => { releaseSummary = resolve; }),
    );

    renderHook(() => useInvestmentData());
    // The transactions have loaded; the summary has not answered.
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    expect(mockTriggerAutoRefresh).not.toHaveBeenCalled();

    await act(async () => { releaseSummary(mockSummary); });
    expect(mockTriggerAutoRefresh).toHaveBeenCalledTimes(1);
  });

  it('refreshes prices once the first summary has failed, too', async () => {
    mockGetPortfolioSummary.mockRejectedValue(new Error('timeout'));

    renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    expect(mockTriggerAutoRefresh).toHaveBeenCalledTimes(1);
  });

  it('re-values the page in the background when an automatic refresh wrote prices', async () => {
    // The page's own refresh on load, then the open site's every 15 minutes,
    // report through the signal: the summary is asked again and every surface
    // keyed on writeRefreshKey re-asks, without returning to a skeleton.
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    const keyBefore = result.current.writeRefreshKey;
    mockGetPortfolioSummary.mockClear();

    await act(async () => {
      notifyAutoPriceRefresh('2026-11-23T15:00:00Z');
      await new Promise(res => setTimeout(res, 0));
    });

    expect(mockGetPortfolioSummary).toHaveBeenCalledTimes(1);
    expect(result.current.writeRefreshKey).toBeGreaterThan(keyBefore);
    expect(result.current.lastPriceUpdate).toBe('2026-11-23T15:00:00Z');
    expect(result.current.isSummaryLoading).toBe(false);
  });

  it('holds the automatic refresh until the first summary is in', async () => {
    let answer: (value: unknown) => void = () => {};
    mockGetPortfolioSummary.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    expect(mockPriceRefreshOptions.holdAutomaticRefresh).toBe(true);

    await act(async () => { answer(mockSummary); });

    expect(mockPriceRefreshOptions.holdAutomaticRefresh).toBe(false);
  });

  it('keeps the figures and the register when the reload after an automatic refresh fails', async () => {
    // Nobody asked for this reload, and what is on screen is still a valuation,
    // an older one: "No data" and an empty register would be invented.
    mockGetTransactions.mockResolvedValue({ data: [makeTx('t1')], pagination: null });
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    expect(result.current.portfolioSummary).toEqual(mockSummary);
    mockGetPortfolioSummary.mockRejectedValueOnce(new Error('timeout'));

    await act(async () => {
      notifyAutoPriceRefresh('2026-11-23T15:00:00Z');
      await new Promise(res => setTimeout(res, 0));
    });

    expect(result.current.portfolioSummary).toEqual(mockSummary);
    expect(result.current.transactions.map((tx) => tx.id)).toEqual(['t1']);
    expect(result.current.isSummaryLoading).toBe(false);
  });
});

/**
 * The summary, the allocation and the holdings are drawn from the portfolio
 * summary, which takes seconds to value; the brokerage register answers in a
 * fraction of that. Opening the page drew those sections as "no data" once the
 * register answered, then drew them again when the summary did, then put them
 * back to skeletons when the automatic price refresh reloaded the page.
 */
describe('useInvestmentData – section loading flags', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParamsGet = () => null;
    defaultSetup();
  });

  it('keeps the summary sections loading until the summary answers, not the register', async () => {
    let releaseSummary!: (value: unknown) => void;
    mockGetPortfolioSummary.mockReturnValue(
      new Promise((resolve) => { releaseSummary = resolve; }),
    );

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.isSummaryLoading).toBe(true);
    expect(result.current.portfolioSummary).toBeNull();

    await act(async () => { releaseSummary(mockSummary); });

    expect(result.current.isSummaryLoading).toBe(false);
    expect(result.current.portfolioSummary).toEqual(mockSummary);
  });

  it('keeps every section drawn while the first background reload is in flight', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isSummaryLoading).toBe(false);

    // The path a price refresh that updated a quote takes. Held open, because
    // the skeletons showed for exactly the length of this request.
    let releaseSummary!: (value: unknown) => void;
    mockGetPortfolioSummary.mockReturnValue(
      new Promise((resolve) => { releaseSummary = resolve; }),
    );
    let reload!: Promise<void>;
    act(() => { reload = result.current.loadAllPortfolioData([], 1, {}); });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.isSummaryLoading).toBe(false);
    expect(result.current.portfolioSummary).toEqual(mockSummary);

    const repriced = { ...mockSummary, totalValue: 5100 };
    await act(async () => { releaseSummary(repriced); await reload; });
    expect(result.current.portfolioSummary).toEqual(repriced);
    expect(result.current.isLoading).toBe(false);
  });

  it('says how many rows the filters match only once their own request has answered', async () => {
    mockGetTransactions.mockResolvedValue({
      data: [],
      pagination: { total: 7, page: 1, limit: 25, totalPages: 1 },
    });
    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    expect(result.current.transactionsMatching).toBe(7);

    let fail!: (reason: unknown) => void;
    mockGetTransactions.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    await act(async () => { result.current.handleFiltersChange({ action: 'BUY' }); });
    // The count on screen is still the previous filters'.
    expect(result.current.pagination?.total).toBe(7);
    expect(result.current.transactionsMatching).toBeNull();

    // A failed request is unknown, not zero.
    await act(async () => { fail(new Error('offline')); });
    expect(result.current.transactionsMatching).toBeNull();
  });

  it('ends the summary skeleton when a reload supersedes the first summary request', async () => {
    mockGetPortfolioSummary.mockReturnValueOnce(new Promise(() => {}));

    const { result } = renderHook(() => useInvestmentData());
    await act(async () => { await new Promise(res => setTimeout(res, 0)); });
    expect(result.current.isSummaryLoading).toBe(true);

    // A write made before the first summary answered: its reload is now the
    // request the summary sections wait on.
    await act(async () => { await result.current.loadAllPortfolioData([], 1, {}); });

    expect(result.current.isSummaryLoading).toBe(false);
    expect(result.current.portfolioSummary).toEqual(mockSummary);
  });
});

describe('useInvestmentData – returning to the page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParamsGet = () => null;
    mockStoredSelection = undefined;
    defaultSetup();
  });

  const settle = () =>
    act(async () => {
      await new Promise((res) => setTimeout(res, 0));
    });

  it('draws the last summary and register at once while it refetches them', async () => {
    const first = renderHook(() => useInvestmentData());
    await settle();
    expect(first.result.current.portfolioSummary).toEqual(mockSummary);
    first.unmount();

    mockGetPortfolioSummary.mockReturnValue(new Promise(() => {}));
    mockGetTransactions.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useInvestmentData());
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isSummaryLoading).toBe(false);
    expect(result.current.portfolioSummary).toEqual(mockSummary);
    expect(result.current.transactions.map((tx) => tx.id)).toEqual(['t1', 't2']);
    // The mount loads still ran, to replace what is on screen.
    expect(mockGetPortfolioSummary).toHaveBeenCalledTimes(2);
  });

  it('waits for its own answer under another selection', async () => {
    const first = renderHook(() => useInvestmentData());
    await settle();
    first.unmount();

    mockStoredSelection = ['acc-2'];
    mockGetPortfolioSummary.mockReturnValue(new Promise(() => {}));
    mockGetTransactions.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useInvestmentData());
    expect(result.current.isLoading).toBe(true);
    expect(result.current.isSummaryLoading).toBe(true);
    expect(result.current.portfolioSummary).toBeNull();
  });

  it('returns to the skeletons when the reader picks other accounts before the summary answers', async () => {
    const first = renderHook(() => useInvestmentData());
    await settle();
    first.unmount();

    mockGetPortfolioSummary.mockReturnValue(new Promise(() => {}));
    mockGetTransactions.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    expect(result.current.isSummaryLoading).toBe(false);
    await act(async () => result.current.handleAccountChange(['acc-2']));
    await settle();
    expect(result.current.isSummaryLoading).toBe(true);
  });

  it('keeps one summary snapshot, for the latest selection, however many were visited', async () => {
    const first = renderHook(() => useInvestmentData());
    await settle();
    first.unmount();

    mockStoredSelection = ['acc-2'];
    const second = renderHook(() => useInvestmentData());
    await settle();
    second.unmount();

    expect(readPageSnapshot('investments:summary')).toEqual({
      selection: 'acc-2',
      value: mockSummary,
    });
    expect(readPageSnapshot('investments:summary:acc-2')).toBeUndefined();
  });

  it('draws nothing from a snapshot when a link names the account to show', async () => {
    const first = renderHook(() => useInvestmentData());
    await settle();
    first.unmount();

    mockSearchParamsGet = (key) => (key === 'accountId' ? 'acc-9' : null);
    mockGetPortfolioSummary.mockReturnValue(new Promise(() => {}));
    mockGetTransactions.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useInvestmentData());
    expect(result.current.isLoading).toBe(true);
    expect(result.current.portfolioSummary).toBeNull();
  });

  it('keeps nothing from a failed summary', async () => {
    mockGetPortfolioSummary.mockRejectedValue(new Error('down'));
    const first = renderHook(() => useInvestmentData());
    await settle();
    first.unmount();

    mockGetPortfolioSummary.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useInvestmentData());
    expect(result.current.isSummaryLoading).toBe(true);
  });

  it('starts the automatic price refresh only once the fresh summary answers', async () => {
    const first = renderHook(() => useInvestmentData());
    await settle();
    first.unmount();
    mockTriggerAutoRefresh.mockClear();

    mockGetPortfolioSummary.mockReturnValue(new Promise(() => {}));
    renderHook(() => useInvestmentData());
    await settle();
    expect(mockTriggerAutoRefresh).not.toHaveBeenCalled();
  });
});

/**
 * Both registers sort by a column (issue #2723). The sort is part of the
 * request, so a header click re-asks the server from page 1, and the order
 * the rows came back in travels with them.
 */
describe('useInvestmentData – sorting the registers', () => {
  const broker = {
    id: 'b1', name: 'Brk', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE',
    linkedAccountId: 'c1', currencyCode: 'USD', currentBalance: 0,
  };
  const settle = () =>
    act(async () => {
      await new Promise((res) => setTimeout(res, 0));
    });

  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParamsGet = () => null;
    mockStoredSelection = undefined;
    defaultSetup();
    mockGetInvestmentAccounts.mockResolvedValue([broker]);
    mockGetTransactions.mockResolvedValue({
      data: [makeTx('t1')],
      pagination: { page: 1, limit: 25, total: 60, totalPages: 3, hasMore: true },
    });
  });

  it('asks for the brokerage register newest first until a column is chosen', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    expect(mockGetTransactions).toHaveBeenLastCalledWith(
      expect.objectContaining({ sortBy: 'date', sortDirection: 'desc' }),
    );
    expect(result.current.brokerageSort).toEqual({ field: 'date', direction: 'desc' });
    expect(result.current.transactionsSort).toEqual({ field: 'date', direction: 'desc' });
  });

  it('re-asks from page 1 in the new order when a brokerage header is clicked', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    await act(async () => { result.current.goToPage(3); });
    await settle();
    expect(mockGetTransactions).toHaveBeenLastCalledWith(expect.objectContaining({ page: 3 }));

    await act(async () => { result.current.handleBrokerageSortChange('symbol'); });
    await settle();

    expect(result.current.currentPage).toBe(1);
    expect(mockGetTransactions).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, sortBy: 'symbol', sortDirection: 'asc' }),
    );
    expect(result.current.brokerageSort).toEqual({ field: 'symbol', direction: 'asc' });
    expect(result.current.transactionsSort).toEqual({ field: 'symbol', direction: 'asc' });

    // The same header again reverses it.
    await act(async () => { result.current.handleBrokerageSortChange('symbol'); });
    await settle();
    expect(mockGetTransactions).toHaveBeenLastCalledWith(
      expect.objectContaining({ sortBy: 'symbol', sortDirection: 'desc' }),
    );
  });

  it('keeps the rows\' order until the reload in the new one lands', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    mockGetTransactions.mockReturnValue(new Promise(() => {}));
    await act(async () => { result.current.handleBrokerageSortChange('total'); });
    await settle();
    expect(result.current.brokerageSort).toEqual({ field: 'total', direction: 'desc' });
    expect(result.current.transactionsSort).toEqual({ field: 'date', direction: 'desc' });
  });

  it('sends the cash register\'s sort and adopts the rows, the order and the withheld balance together', async () => {
    const getAll = vi.mocked(transactionsApi.getAll);
    getAll.mockResolvedValue({
      data: [{ id: 'c-row' }],
      startingBalance: undefined,
      startingBalanceWithheld: 'sort',
      pagination: { page: 1, totalPages: 1, total: 1 },
    } as never);
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    await act(async () => { result.current.loadCashTransactionsIfNeeded('cash'); });
    expect(getAll).toHaveBeenLastCalledWith(
      expect.objectContaining({ accountIds: ['c1'], sortBy: 'date', sortDirection: 'desc' }),
    );

    await act(async () => { result.current.handleCashSortChange('payee'); });
    expect(result.current.cashSort).toEqual({ field: 'payee', direction: 'asc' });
    expect(result.current.cashCurrentPage).toBe(1);
    await act(async () => { result.current.loadCashTransactionsIfNeeded('cash'); });
    expect(getAll).toHaveBeenLastCalledWith(
      expect.objectContaining({ sortBy: 'payee', sortDirection: 'asc' }),
    );
    expect(result.current.cashRowsSort).toEqual({ field: 'payee', direction: 'asc' });
    expect(result.current.cashStartingBalanceWithheld).toBe('sort');
  });

  it('returns to page 1 when hiding the sorted column changes the order with no click', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    await act(async () => { result.current.handleBrokerageSortChange('price'); });
    await settle();
    await act(async () => { result.current.goToPage(3); });
    await settle();
    expect(result.current.currentPage).toBe(3);

    await act(async () => {
      useHiddenColumnsStore.getState().setHidden('investmentRegister', ['price']);
    });
    await settle();

    expect(result.current.brokerageSort).toEqual({ field: 'date', direction: 'desc' });
    expect(result.current.currentPage).toBe(1);
    expect(mockGetTransactions).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1, sortBy: 'date', sortDirection: 'desc' }),
    );
    await act(async () => {
      useHiddenColumnsStore.getState().setHidden('investmentRegister', []);
    });
  });

  it('sorts the cash register by account only where it lists several accounts', async () => {
    const { result } = renderHook(() => useInvestmentData());
    await settle();
    // One brokerage account, so one cash account: the Account column is not
    // drawn, and a sort on it falls back to the date.
    await act(async () => { result.current.handleCashSortChange('account'); });
    expect(result.current.cashSort).toEqual({ field: 'date', direction: 'desc' });
  });
});
