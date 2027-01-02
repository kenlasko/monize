import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@/test/render';

const mockPush = vi.fn();
const mockReplace = vi.fn();
let mockSearchParams = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
  useSearchParams: () => mockSearchParams,
}));

vi.mock('@/lib/account-utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/account-utils')>()),
  isInvestmentBrokerageAccount: () => false,
}));

vi.mock('@/lib/categoryUtils', async (importOriginal) => {
  // Keep the real, pure category-option helpers (buildCategoryFilterOptions,
  // resolveSelectedCategories) so the hook's category logic is exercised;
  // only the color/label maps are stubbed to trivial values.
  const actual = await importOriginal<typeof import('@/lib/categoryUtils')>();
  return {
    ...actual,
    buildCategoryColorMap: () => new Map(),
    buildCategoryLabelMap: () => new Map(),
  };
});

import { useTransactionFilters } from './useTransactionFilters';
import { NO_ACCOUNT_ID } from '@/lib/no-account';
import { EMPTY_TRANSACTION_FILTERS, filtersFromParams } from '@/lib/transaction-filters';
import { useAuthStore } from '@/store/authStore';

const incomeCategory = { id: 'cat-salary', name: 'Salary', categoryType: 'income' as const, parentId: null };
const incomeCategory2 = { id: 'cat-bonus', name: 'Bonus', categoryType: 'income' as const, parentId: null };
const expenseCategory = { id: 'cat-food', name: 'Food', categoryType: 'expense' as const, parentId: null };
const expenseCategory2 = { id: 'cat-rent', name: 'Rent', categoryType: 'expense' as const, parentId: null };

const allCategories = [incomeCategory, incomeCategory2, expenseCategory, expenseCategory2] as any[];

const defaultOptions = {
  accounts: [],
  categories: allCategories,
  payees: [],
  tags: [],
  institutions: [],
  weekStartsOn: 1 as const,
};

describe('useTransactionFilters - categoryType', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
    localStorage.clear();
  });

  it('resolves categoryType=income to the income pseudo-id, never the ids', () => {
    mockSearchParams = new URLSearchParams('categoryType=income&startDate=2024-01-01');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterCategoryIds).toEqual(['income']);
  });

  it('resolves categoryType=expense to the expense pseudo-id, never the ids', () => {
    mockSearchParams = new URLSearchParams('categoryType=expense&startDate=2024-01-01');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterCategoryIds).toEqual(['expense']);
  });

  it('uses explicit categoryIds when categoryType is not present', () => {
    mockSearchParams = new URLSearchParams('categoryIds=cat-food&startDate=2024-01-01');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterCategoryIds).toEqual(['cat-food']);
  });

  it('prefers categoryType over categoryIds when both present', () => {
    mockSearchParams = new URLSearchParams('categoryType=income&categoryIds=cat-food&startDate=2024-01-01');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterCategoryIds).toEqual(['income']);
  });

  it('returns empty category filter when no URL params present and no localStorage', () => {
    mockSearchParams = new URLSearchParams();
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterCategoryIds).toEqual([]);
  });
});

describe('useTransactionFilters - category type canonicalisation', () => {
  // A few hundred categories used to overflow the request line and the page
  // URL once every id of a type was selected (Select All, or a whole type
  // ticked by hand). The hook exposes the collapsed form everywhere.
  const manyCategories = Array.from({ length: 300 }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    name: `Category ${i}`,
    categoryType: i % 3 === 0 ? ('income' as const) : ('expense' as const),
    parentId: null,
  })) as any[];

  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
    localStorage.clear();
  });

  it('collapses a selection of every category into the pseudo-ids and keeps the URL short', () => {
    const { result } = renderHook(() =>
      useTransactionFilters({ ...defaultOptions, categories: manyCategories }),
    );
    act(() => {
      result.current.setFilterCategoryIds([
        'uncategorized', 'transfer', ...manyCategories.map((c) => c.id),
      ]);
    });
    expect(result.current.filterCategoryIds).toEqual(['uncategorized', 'transfer', 'income', 'expense']);
    act(() => {
      result.current.updateUrl(1);
    });
    const url = mockReplace.mock.calls[0][0] as string;
    expect(url).toContain('categoryIds=uncategorized%2Ctransfer%2Cincome%2Cexpense');
    expect(url.length).toBeLessThan(200);
  });

  it('collapses an oversized list stored before the fix once categories load', () => {
    localStorage.setItem(
      'transactions.filter.categoryIds',
      JSON.stringify(manyCategories.filter((c) => c.categoryType === 'income').map((c) => c.id)),
    );
    const { result } = renderHook(() =>
      useTransactionFilters({ ...defaultOptions, categories: manyCategories }),
    );
    expect(result.current.filterCategoryIds).toEqual(['income']);
  });

  it('leaves a partial type as ids and keeps the pseudo-ids through pruning', () => {
    const { result, rerender } = renderHook(
      (props: any) => useTransactionFilters(props),
      { initialProps: { ...defaultOptions, categories: [] as any[] } as any },
    );
    act(() => {
      result.current.setFilterCategoryIds(['income', 'cat-food', 'missing']);
    });
    rerender({ ...defaultOptions, categories: allCategories } as any);
    expect(result.current.filterCategoryIds).toEqual(['income', 'cat-food']);
  });
});

describe('useTransactionFilters - URL/localStorage initialization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
    localStorage.clear();
  });

  it('reads filters from localStorage when no URL params present', () => {
    localStorage.setItem('transactions.filter.accountIds', JSON.stringify(['acc-1']));
    localStorage.setItem('transactions.filter.search', 'test');
    localStorage.setItem('transactions.filter.startDate', '2024-01-01');
    localStorage.setItem('transactions.filter.amountFrom', '10');
    localStorage.setItem('transactions.filter.amountTo', '100');
    localStorage.setItem('transactions.filter.timePeriod', 'custom');

    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterAccountIds).toEqual(['acc-1']);
    expect(result.current.filterSearch).toBe('test');
    expect(result.current.filterStartDate).toBe('2024-01-01');
    expect(result.current.filterAmountFrom).toBe('10');
    expect(result.current.filterAmountTo).toBe('100');
    expect(result.current.filterTimePeriod).toBe('custom');
  });

  it('handles invalid JSON in localStorage gracefully', () => {
    localStorage.setItem('transactions.filter.accountIds', 'not-json');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterAccountIds).toEqual([]);
  });

  it('handles invalid JSON for stored value (account status)', () => {
    localStorage.setItem('transactions.filter.accountStatus', 'not-json');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterAccountStatus).toBe('');
  });

  it('falls back to single accountId param when accountIds plural not present', () => {
    mockSearchParams = new URLSearchParams('accountId=acc-x&startDate=2024-01-01');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterAccountIds).toEqual(['acc-x']);
  });

  it('falls back to single payeeId param when payeeIds plural not present', () => {
    mockSearchParams = new URLSearchParams('payeeId=p1&startDate=2024-01-01');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterPayeeIds).toEqual(['p1']);
  });

  it('reads excludePayeeIds as the payees hidden, an empty one as every payee', () => {
    mockSearchParams = new URLSearchParams('excludePayeeIds=p1,p2');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterPayeeIds).toEqual(['p1', 'p2']);
    expect(result.current.filterPayeeExclude).toBe(true);

    mockSearchParams = new URLSearchParams('excludePayeeIds=');
    const { result: all } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(all.current.filterPayeeIds).toEqual([]);
    expect(all.current.filterPayeeExclude).toBe(true);
  });

  it('writes an exclude selection as excludePayeeIds, even when it hides nobody', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.setFilterPayeeSelection(['p1'], true));
    act(() => result.current.updateUrl(1));
    let url = new URL(mockReplace.mock.calls.at(-1)?.[0], 'http://localhost');
    expect(url.searchParams.get('excludePayeeIds')).toBe('p1');
    expect(url.searchParams.has('payeeIds')).toBe(false);

    act(() => result.current.setFilterPayeeSelection([], true));
    act(() => result.current.updateUrl(1));
    url = new URL(mockReplace.mock.calls.at(-1)?.[0], 'http://localhost');
    expect(url.searchParams.get('excludePayeeIds')).toBe('');
  });

  it('a plain payee list (a row click) leaves the exclude mode', () => {
    mockSearchParams = new URLSearchParams('excludePayeeIds=p1');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.handlePayeeFilterClick('p2'));
    expect(result.current.filterPayeeIds).toEqual(['p2']);
    expect(result.current.filterPayeeExclude).toBe(false);
  });

  it('initializes timePeriod to custom when start/end dates are in URL', () => {
    mockSearchParams = new URLSearchParams('startDate=2024-01-01&endDate=2024-12-31');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterTimePeriod).toBe('custom');
  });

  it('initializes amountFrom/amountTo from URL params', () => {
    mockSearchParams = new URLSearchParams('amountFrom=10&amountTo=50');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterAmountFrom).toBe('10');
    expect(result.current.filterAmountTo).toBe('50');
  });

  it('initializes the deep-link target from a valid targetTransactionId param', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    mockSearchParams = new URLSearchParams(`targetTransactionId=${id}`);
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.highlightTransactionId).toBe(id);
    expect(result.current.targetTransactionIdRef.current).toBe(id);
  });

  it('ignores a malformed targetTransactionId param', () => {
    mockSearchParams = new URLSearchParams('targetTransactionId=not-a-uuid');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.highlightTransactionId).toBeNull();
    expect(result.current.targetTransactionIdRef.current).toBeNull();
  });

  it('honours an explicit accountStatus on a soft-navigation deep link', () => {
    const id = '33333333-3333-4333-8333-333333333333';
    localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('closed'));
    mockSearchParams = new URLSearchParams('accountIds=acc-1');
    const { result, rerender } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterAccountStatus).toBe('closed');

    act(() => {
      mockSearchParams = new URLSearchParams(`targetTransactionId=${id}&accountStatus=all`);
      rerender();
    });

    expect(result.current.highlightTransactionId).toBe(id);
    expect(result.current.filterAccountStatus).toBe('');
    // For this visit only: the saved preference is what the next visit reads.
    expect(localStorage.getItem('transactions.filter.accountStatus')).toBe('"closed"');
  });

  it.each(['income', 'expense'])('retains the %s report side when paging and clears it with the filters', (side) => {
    mockSearchParams = new URLSearchParams({ reportSide: side, startDate: '2025-09-01' });
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.reportSide).toBe(side);
    expect(result.current.filterCategoryIds).toEqual([]);
    act(() => result.current.updateUrl(2));
    const url = new URL(mockReplace.mock.calls.at(-1)?.[0], 'http://localhost');
    expect(url.searchParams.get('reportSide')).toBe(side);
    expect(url.searchParams.get('page')).toBe('2');
    act(() => result.current.clearFilters());
    expect(result.current.reportSide).toBeUndefined();
  });

  it('keeps a budget float row when paging, counts it, and clears it with the filters (issue #2922)', () => {
    mockSearchParams = new URLSearchParams({
      floatBudgetId: '11111111-2222-4333-8444-555555555555',
      floatCategoryId: '66666666-7777-4888-8999-aaaaaaaaaaaa',
      startDate: '2026-01-01',
    });
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.budgetFloat).toEqual({ budgetId: '11111111-2222-4333-8444-555555555555', categoryId: '66666666-7777-4888-8999-aaaaaaaaaaaa' });
    // The link's own filters replace the stored ones; the float is one of them.
    expect(result.current.filterCategoryIds).toEqual([]);
    expect(result.current.activeFilterCount).toBe(2);
    act(() => result.current.updateUrl(2));
    const url = new URL(mockReplace.mock.calls.at(-1)?.[0], 'http://localhost');
    expect(url.searchParams.get('floatBudgetId')).toBe('11111111-2222-4333-8444-555555555555');
    expect(url.searchParams.get('floatCategoryId')).toBe('66666666-7777-4888-8999-aaaaaaaaaaaa');
    act(() => result.current.clearFilters());
    expect(result.current.budgetFloat).toBeUndefined();
  });

  it('keeps a Sankey transfer node when paging, counts it, and clears it with the filters (issue #3251)', () => {
    const flowAccountIds = '11111111-2222-4333-8444-555555555555,66666666-7777-4888-8999-aaaaaaaaaaaa';
    mockSearchParams = new URLSearchParams({ flowNode: 'class:savings', flowAccountIds });
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.sankeyFlow).toEqual({ node: 'class:savings', accountIds: flowAccountIds.split(',') });
    expect(result.current.filterCategoryIds).toEqual([]);
    expect(result.current.activeFilterCount).toBe(1);
    act(() => result.current.updateUrl(2));
    const url = new URL(mockReplace.mock.calls.at(-1)?.[0], 'http://localhost');
    expect(url.searchParams.get('flowNode')).toBe('class:savings');
    expect(url.searchParams.get('flowAccountIds')).toBe(flowAccountIds);
    act(() => result.current.clearFilters());
    expect(result.current.sankeyFlow).toBeUndefined();
  });

  it.each([
    [{ floatBudgetId: 'not-a-uuid' }, undefined],
    [{ floatCategoryId: '66666666-7777-4888-8999-aaaaaaaaaaaa' }, undefined],
    [{ floatBudgetId: '11111111-2222-4333-8444-555555555555', floatCategoryId: 'Restaurants' }, undefined],
    [{ floatBudgetId: '11111111-2222-4333-8444-555555555555', reportSide: 'expense' }, undefined],
    [{ floatBudgetId: '11111111-2222-4333-8444-555555555555' }, { budgetId: '11111111-2222-4333-8444-555555555555' }],
    [{ floatBudgetId: '11111111-2222-4333-8444-555555555555', floatCategoryId: 'uncategorized' }, { budgetId: '11111111-2222-4333-8444-555555555555', categoryId: 'uncategorized' }],
  ])('reads the float filter from a link: %o', (params, expected) => {
    expect(filtersFromParams(new URLSearchParams(params)).budgetFloat).toEqual(expected);
  });

  it('keeps a link-applied Show Accounts in the rewritten URL, so a reload still honours it', () => {
    mockReplace.mockClear();
    localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('active'));
    mockSearchParams = new URLSearchParams('accountIds=acc-1&accountStatus=all');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.updateUrl(1));
    expect(mockReplace.mock.calls.at(-1)?.[0]).toContain('accountStatus=all');
  });

  it('adds no accountStatus to the URL when no link set one', () => {
    mockReplace.mockClear();
    mockSearchParams = new URLSearchParams('accountIds=acc-1');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.updateUrl(1));
    expect(mockReplace.mock.calls.at(-1)?.[0]).not.toContain('accountStatus');
  });

  it('takes the link out of the URL once the reader overrules it', () => {
    mockReplace.mockClear();
    mockSearchParams = new URLSearchParams('accountIds=acc-1&accountStatus=all');
    window.history.replaceState(null, '', '/transactions?accountIds=acc-1&accountStatus=all');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.setFilterAccountStatus('active'));
    expect(mockReplace).toHaveBeenLastCalledWith('/transactions?accountIds=acc-1', { scroll: false });
    window.history.replaceState(null, '', '/');
  });

  it('goes back to the saved preference on Back to an entry with no link', () => {
    localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('active'));
    mockSearchParams = new URLSearchParams('accountIds=acc-1&accountStatus=all');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterAccountStatus).toBe('');
    window.history.replaceState(null, '', '/transactions?accountIds=acc-1');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(result.current.filterAccountStatus).toBe('active');
    window.history.replaceState(null, '', '/');
  });

  it('saves the Show Accounts choice the reader makes after a link applied one', () => {
    localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('closed'));
    mockSearchParams = new URLSearchParams('accountStatus=all');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(localStorage.getItem('transactions.filter.accountStatus')).toBe('"closed"');

    act(() => {
      result.current.setFilterAccountStatus('active');
    });

    expect(localStorage.getItem('transactions.filter.accountStatus')).toBe('"active"');
  });

  it('applies a targetTransactionId that arrives via soft navigation while mounted', () => {
    const id = '22222222-2222-4222-8222-222222222222';
    // A persisted Show Accounts preference must survive the deep link, the same
    // way the cross-page path keeps it.
    localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('closed'));
    // Mounted with an active account filter and no deep link.
    mockSearchParams = new URLSearchParams('accountIds=acc-1');
    const { result, rerender } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterAccountIds).toEqual(['acc-1']);
    expect(result.current.filterAccountStatus).toBe('closed');
    expect(result.current.highlightTransactionId).toBeNull();

    // Soft navigation to the AI "View transaction" deep link, same page.
    act(() => {
      mockSearchParams = new URLSearchParams(`targetTransactionId=${id}`);
      rerender();
    });

    expect(result.current.targetTransactionIdRef.current).toBe(id);
    expect(result.current.highlightTransactionId).toBe(id);
    // Existing filters are dropped so the target row is not hidden by them.
    expect(result.current.filterAccountIds).toEqual([]);
    // ...but the Show Accounts toggle is preserved (matches the cross-page path).
    expect(result.current.filterAccountStatus).toBe('closed');
  });

  it('re-triggers the same targetTransactionId after the param is consumed', () => {
    const id = '33333333-3333-4333-8333-333333333333';
    mockSearchParams = new URLSearchParams();
    const { result, rerender } = renderHook(() => useTransactionFilters(defaultOptions));

    // First "View transaction" click.
    act(() => {
      mockSearchParams = new URLSearchParams(`targetTransactionId=${id}`);
      rerender();
    });
    expect(result.current.highlightTransactionId).toBe(id);

    // The load strips the param from the URL, and the highlight clears.
    act(() => {
      mockSearchParams = new URLSearchParams();
      rerender();
      result.current.setHighlightTransactionId(null);
    });
    expect(result.current.highlightTransactionId).toBeNull();

    // Clicking the same link again re-applies the deep link.
    act(() => {
      mockSearchParams = new URLSearchParams(`targetTransactionId=${id}`);
      rerender();
    });
    expect(result.current.highlightTransactionId).toBe(id);
    expect(result.current.targetTransactionIdRef.current).toBe(id);
  });

  it('ignores a malformed targetTransactionId that arrives via soft navigation', () => {
    mockSearchParams = new URLSearchParams();
    const { result, rerender } = renderHook(() => useTransactionFilters(defaultOptions));

    act(() => {
      mockSearchParams = new URLSearchParams('targetTransactionId=not-a-uuid');
      rerender();
    });

    expect(result.current.highlightTransactionId).toBeNull();
    expect(result.current.targetTransactionIdRef.current).toBeNull();
  });

  it('reads tagIds from URL params', () => {
    mockSearchParams = new URLSearchParams('tagIds=t1,t2');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterTagIds).toEqual(['t1', 't2']);
  });

  it('reads valid statuses from URL params and drops unknown values', () => {
    mockSearchParams = new URLSearchParams('statuses=UNRECONCILED,CLEARED,BOGUS');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterStatuses).toEqual(['UNRECONCILED', 'CLEARED']);
  });

  it('reads statuses from localStorage when no URL params present', () => {
    localStorage.setItem('transactions.filter.statuses', JSON.stringify(['VOID']));
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterStatuses).toEqual(['VOID']);
  });

  it('initializes currentPage from URL', () => {
    mockSearchParams = new URLSearchParams('page=3');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.currentPage).toBe(3);
  });
});

describe('useTransactionFilters - entity deep-link watcher', () => {
  const payeeUuid = '44444444-4444-4444-8444-444444444444';
  const accountUuid = '55555555-5555-4555-8555-555555555555';
  const categoryUuid = '66666666-6666-4666-8666-666666666666';

  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
    localStorage.clear();
  });

  it('applies a singular payeeId that arrives via soft navigation and clears other filters', () => {
    localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('closed'));
    mockSearchParams = new URLSearchParams('accountIds=acc-1&startDate=2026-01-01&search=coffee');
    const { result, rerender } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterAccountIds).toEqual(['acc-1']);

    act(() => {
      result.current.goToPage(4);
    });

    // AI chat entity link clicked while the page is already mounted.
    act(() => {
      mockSearchParams = new URLSearchParams(`payeeId=${payeeUuid}`);
      rerender();
    });

    expect(result.current.filterPayeeIds).toEqual([payeeUuid]);
    expect(result.current.filterAccountIds).toEqual([]);
    expect(result.current.filterStartDate).toBe('');
    expect(result.current.filterSearch).toBe('');
    expect(result.current.searchInput).toBe('');
    expect(result.current.currentPage).toBe(1);
    // The link click already pushed history; the hook must not push again.
    expect(result.current.isFilterChange.current).toBe(false);
    // Show Accounts toggle preserved for payee links.
    expect(result.current.filterAccountStatus).toBe('closed');
  });

  it('applies an accountId deep link and honours accountStatus=all', () => {
    localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('active'));
    mockSearchParams = new URLSearchParams();
    const { result, rerender } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterAccountStatus).toBe('active');

    act(() => {
      mockSearchParams = new URLSearchParams(`accountId=${accountUuid}&accountStatus=all`);
      rerender();
    });

    expect(result.current.filterAccountIds).toEqual([accountUuid]);
    expect(result.current.filterAccountStatus).toBe('');
    expect(localStorage.getItem('transactions.filter.accountStatus')).toBe('"active"');
  });

  it('applies a categoryId deep link, including the special pseudo-categories', () => {
    mockSearchParams = new URLSearchParams();
    const { result, rerender } = renderHook(() => useTransactionFilters(defaultOptions));

    act(() => {
      mockSearchParams = new URLSearchParams(`categoryId=${categoryUuid}`);
      rerender();
    });
    expect(result.current.filterCategoryIds).toEqual([categoryUuid]);

    act(() => {
      mockSearchParams = new URLSearchParams('categoryId=uncategorized');
      rerender();
    });
    expect(result.current.filterCategoryIds).toEqual(['uncategorized']);
  });

  it('does not re-apply an unchanged signature (page URL rewrites keep later edits)', () => {
    mockSearchParams = new URLSearchParams();
    const { result, rerender } = renderHook(() => useTransactionFilters(defaultOptions));

    act(() => {
      mockSearchParams = new URLSearchParams(`payeeId=${payeeUuid}`);
      rerender();
    });
    expect(result.current.filterPayeeIds).toEqual([payeeUuid]);

    // The user narrows further before the URL is rewritten to plural form.
    act(() => {
      result.current.setFilterStartDate('2026-02-01');
      rerender();
    });
    expect(result.current.filterStartDate).toBe('2026-02-01');
  });

  it('re-triggers the same entity link after the singular param is consumed', () => {
    mockSearchParams = new URLSearchParams();
    const { result, rerender } = renderHook(() => useTransactionFilters(defaultOptions));

    act(() => {
      mockSearchParams = new URLSearchParams(`payeeId=${payeeUuid}`);
      rerender();
    });
    expect(result.current.filterPayeeIds).toEqual([payeeUuid]);

    // The page effect rewrote the URL to the plural form, and the user then
    // cleared the filter manually.
    act(() => {
      mockSearchParams = new URLSearchParams(`payeeIds=${payeeUuid}`);
      rerender();
      result.current.setFilterPayeeIds([]);
    });
    expect(result.current.filterPayeeIds).toEqual([]);

    // Clicking the same chat link again re-applies the filter.
    act(() => {
      mockSearchParams = new URLSearchParams(`payeeId=${payeeUuid}`);
      rerender();
    });
    expect(result.current.filterPayeeIds).toEqual([payeeUuid]);
  });

  it('does not double-apply a singular param present at mount (co-applied filters survive)', () => {
    mockSearchParams = new URLSearchParams(`payeeId=${payeeUuid}&startDate=2026-01-01`);
    const { result, rerender } = renderHook(() => useTransactionFilters(defaultOptions));

    expect(result.current.filterPayeeIds).toEqual([payeeUuid]);
    expect(result.current.filterStartDate).toBe('2026-01-01');

    // Effects re-run with the same URL; the mount-applied startDate must survive.
    act(() => {
      rerender();
    });
    expect(result.current.filterStartDate).toBe('2026-01-01');
  });

  it('ignores a malformed singular entity id', () => {
    mockSearchParams = new URLSearchParams();
    const { result, rerender } = renderHook(() => useTransactionFilters(defaultOptions));

    act(() => {
      result.current.setFilterStartDate('2026-03-01');
    });

    act(() => {
      mockSearchParams = new URLSearchParams('payeeId=not-a-uuid');
      rerender();
    });

    expect(result.current.filterPayeeIds).toEqual([]);
    expect(result.current.filterStartDate).toBe('2026-03-01');
  });

  it('yields to the targetTransactionId watcher when both params are present', () => {
    const targetId = '77777777-7777-4777-8777-777777777777';
    mockSearchParams = new URLSearchParams();
    const { result, rerender } = renderHook(() => useTransactionFilters(defaultOptions));

    act(() => {
      mockSearchParams = new URLSearchParams(
        `payeeId=${payeeUuid}&targetTransactionId=${targetId}`,
      );
      rerender();
    });

    // The transaction deep link wins: filters are cleared for the highlight
    // and the entity param is not applied on top of it.
    expect(result.current.highlightTransactionId).toBe(targetId);
    expect(result.current.filterPayeeIds).toEqual([]);
  });
});

describe('useTransactionFilters - derived data and options', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
    localStorage.clear();
  });

  const accounts = [
    { id: 'a1', name: 'Bank A', isClosed: false } as any,
    { id: 'a2', name: 'Bank B', isClosed: true } as any,
  ];

  const payees = [
    { id: 'p1', name: 'Beta', isActive: true } as any,
    { id: 'p2', name: 'Alpha', isActive: true } as any,
    { id: 'p3', name: 'Gamma', isActive: false } as any,
  ];

  const tags = [
    { id: 't1', name: 'Tag B' } as any,
    { id: 't2', name: 'Tag A' } as any,
  ];

  it('filters out brokerage and closed/active accounts based on accountStatus', () => {
    const { result, rerender } = renderHook(
      (props: any) => useTransactionFilters(props),
      { initialProps: { ...defaultOptions, accounts } as any },
    );
    expect(result.current.filteredAccounts).toHaveLength(2);

    act(() => {
      result.current.setFilterAccountStatus('active');
    });
    rerender({ ...defaultOptions, accounts } as any);
    expect(result.current.filteredAccounts.every(a => !a.isClosed)).toBe(true);

    act(() => {
      result.current.setFilterAccountStatus('closed');
    });
    rerender({ ...defaultOptions, accounts } as any);
    expect(result.current.filteredAccounts.every(a => a.isClosed)).toBe(true);
  });

  // `accountFilterOptions` sorts for display, and `filteredAccounts` is what the
  // transactions page derives the bulk-update account scope from. Sorting in
  // place reordered that scope as a side effect of rendering the dropdown, so
  // the scope's value depended on which memo ran first.
  it('sorts the account dropdown without reordering filteredAccounts', () => {
    const unsorted = [
      { id: 'a3', name: 'Zebra Credit Union', isClosed: false } as any,
      { id: 'a1', name: 'Alpha Bank', isClosed: false } as any,
    ];
    const { result } = renderHook(() =>
      useTransactionFilters({ ...defaultOptions, accounts: unsorted } as any),
    );

    expect(result.current.accountFilterOptions.map(o => o.label)).toEqual([
      'Alpha Bank',
      'Zebra Credit Union',
    ]);
    expect(result.current.filteredAccounts.map(a => a.id)).toEqual(['a3', 'a1']);
    expect(unsorted.map(a => a.id)).toEqual(['a3', 'a1']);
  });

  it('lists favourite accounts first under the switcher\'s section headings', () => {
    const mixed = [
      { id: 'a1', name: 'Alpha Bank', isClosed: false, isFavourite: false } as any,
      { id: 'a2', name: 'Zebra Credit Union', isClosed: false, isFavourite: true, favouriteSortOrder: 1 } as any,
      { id: 'a3', name: 'Mid Savings', isClosed: false, isFavourite: true, favouriteSortOrder: 0 } as any,
    ];
    const { result } = renderHook(() =>
      useTransactionFilters({ ...defaultOptions, accounts: mixed } as any),
    );

    expect(
      result.current.accountFilterOptions.map(o => [o.label, o.group]),
    ).toEqual([
      ['Mid Savings', 'Favourites'],
      ['Zebra Credit Union', 'Favourites'],
      ['Alpha Bank', 'Other accounts'],
    ]);
  });

  it('leaves the account list unsectioned when nothing is a favourite', () => {
    const { result } = renderHook(() =>
      useTransactionFilters({
        ...defaultOptions,
        accounts: [{ id: 'a1', name: 'Alpha Bank', isClosed: false } as any],
      } as any),
    );

    expect(result.current.accountFilterOptions[0].group).toBeUndefined();
  });

  it('sorts payees alphabetically and excludes inactive', () => {
    const { result } = renderHook(() => useTransactionFilters({ ...defaultOptions, payees } as any));
    const labels = result.current.payeeFilterOptions.map(o => o.label);
    expect(labels).toEqual(['Alpha', 'Beta']);
    expect(labels.includes('Gamma')).toBe(false);
  });

  it('offers an inactive payee the filter names, and every payee in "all except" mode', () => {
    const { result } = renderHook(() => useTransactionFilters({ ...defaultOptions, payees } as any));
    act(() => result.current.setFilterPayeeSelection(['p3'], false));
    expect(result.current.payeeFilterOptions.map(o => o.label)).toEqual(['Alpha', 'Beta', 'Gamma']);

    act(() => result.current.setFilterPayeeSelection([], true));
    expect(result.current.payeeFilterOptions.map(o => o.label)).toEqual(['Alpha', 'Beta', 'Gamma']);

    act(() => result.current.setFilterPayeeSelection([], false));
    expect(result.current.payeeFilterOptions.map(o => o.label)).toEqual(['Alpha', 'Beta']);
  });

  it('sorts tag options alphabetically', () => {
    const { result } = renderHook(() => useTransactionFilters({ ...defaultOptions, tags } as any));
    expect(result.current.tagFilterOptions.map(o => o.label)).toEqual(['Tag A', 'Tag B']);
  });

  it('builds category options including special and hierarchical entries', () => {
    const cats = [
      { id: 'p', name: 'Parent', parentId: null } as any,
      { id: 'c', name: 'Child', parentId: 'p' } as any,
    ];
    const { result } = renderHook(() => useTransactionFilters({ ...defaultOptions, categories: cats } as any));
    expect(result.current.categoryFilterOptions[0].value).toBe('uncategorized');
    expect(result.current.categoryFilterOptions[1].value).toBe('transfer');
    const parent = result.current.categoryFilterOptions.find(o => o.value === 'p') as any;
    expect(parent?.children?.[0]?.value).toBe('c');
  });

  it('returns selected categories with special "uncategorized" and "transfer" entries', () => {
    const cats = [{ id: 'c1', name: 'Food', parentId: null } as any];
    mockSearchParams = new URLSearchParams('categoryIds=uncategorized,transfer,c1');
    const { result } = renderHook(() => useTransactionFilters({ ...defaultOptions, categories: cats } as any));
    const names = result.current.selectedCategories.map((c: any) => c.name);
    expect(names).toContain('Uncategorized');
    expect(names).toContain('Transfers');
    expect(names).toContain('Food');
  });

  it('counts active filters correctly', () => {
    mockSearchParams = new URLSearchParams('startDate=2024-01-01&endDate=2024-12-31&search=foo&amountFrom=1&amountTo=2&accountIds=a1');
    const { result } = renderHook(() => useTransactionFilters({ ...defaultOptions, accounts } as any));
    // One per chip: the accounts, the date and the amount. The search has none:
    // its text stays on screen in its box.
    expect(result.current.activeFilterCount).toBe(3);
    expect(result.current.activeFilterNames).toEqual(['accounts', 'date', 'amount']);
  });

  it('does not count a tag-key contains / notContains until it has a term, as the server reads it', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.setFilterTagKey('country');
    });
    // hasValue (the default) needs no term.
    expect(result.current.activeFilterCount).toBe(1);

    act(() => {
      result.current.setFilterTagKeyOp('notContains');
    });
    expect(result.current.activeFilterCount).toBe(0);

    act(() => {
      result.current.setFilterTagKeyValue('   ');
    });
    expect(result.current.activeFilterCount).toBe(0);

    act(() => {
      result.current.setFilterTagKeyValue('usa');
    });
    expect(result.current.activeFilterCount).toBe(1);
  });

  it('does not count a whitespace-only tag key', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.setFilterTagKey('   ');
    });
    expect(result.current.activeFilterCount).toBe(0);
  });
});

describe('useTransactionFilters - sync effects when entity lists change', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
    localStorage.clear();
  });

  it('keeps a ticked account the Show Accounts choice leaves out, and forgets a deleted one', () => {
    const accs = [
      { id: 'a1', name: 'A', isClosed: false } as any,
      { id: 'a2', name: 'B', isClosed: true } as any,
    ];
    mockSearchParams = new URLSearchParams('accountIds=a1,a2');
    const { result, rerender } = renderHook(
      (props: any) => useTransactionFilters(props),
      { initialProps: { ...defaultOptions, accounts: accs } as any },
    );
    act(() => {
      result.current.setFilterAccountStatus('closed');
    });
    expect(result.current.filterAccountIds).toEqual(['a1', 'a2']);
    expect(result.current.filteredAccounts.map((a) => a.id)).toEqual(['a2']);

    rerender({ ...defaultOptions, accounts: [accs[1]] } as any);
    expect(result.current.filterAccountIds).toEqual(['a2']);
  });

  it('keeps the last id of a saved filter whose records are all gone, over a reload too', () => {
    const payees = [{ id: 'p1', name: 'A', isActive: true }];
    const initial = { ...defaultOptions, payees } as any;
    const { result, unmount } = renderHook(() => useTransactionFilters(initial));
    act(() =>
      result.current.applyFilterSet(
        { ...EMPTY_TRANSACTION_FILTERS, payeeIds: ['gone'], tagIds: ['t1'], fromSaved: true },
        '',
      ),
    );
    // Dropping it would list every transaction in place of none.
    expect(result.current.filterPayeeIds).toEqual(['gone']);

    mockReplace.mockClear();
    act(() => result.current.updateUrl(1));
    const link = String(mockReplace.mock.calls.at(-1)?.[0]).split('?')[1];
    unmount();
    mockSearchParams = new URLSearchParams(link);
    const { result: reloaded } = renderHook(() => useTransactionFilters(initial));
    expect(reloaded.current.filterPayeeIds).toEqual(['gone']);
  });

  it('treats a saved account filter as a saved one, over a reload and on the next visit', () => {
    localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('active'));
    const institutions = [{ id: 'north', name: 'North' }];
    const accounts = [{ id: 'a1', name: 'A', isClosed: false, institutionId: 'north' }];
    const props = { ...defaultOptions, institutions, accounts } as any;
    const { result, unmount } = renderHook(() => useTransactionFilters(props));
    act(() =>
      result.current.applyAccountFilter(
        { facets: { status: 'closed', institutionIds: ['gone'], accountTypes: [], taxAdvantaged: '' } },
        [],
      ),
    );
    expect(result.current.filterState).toMatchObject({ institutionIds: ['gone'], fromSaved: 'accounts' });
    mockReplace.mockClear();
    act(() => result.current.updateUrl(1));
    const link = String(mockReplace.mock.calls.at(-1)?.[0]).split('?')[1];
    unmount();

    mockSearchParams = new URLSearchParams(link);
    const reloaded = renderHook(() => useTransactionFilters(props));
    expect(reloaded.result.current.filterState.institutionIds).toEqual(['gone']);
    expect(reloaded.result.current.filterAccountStatus).toBe('closed');
    reloaded.unmount();

    mockSearchParams = new URLSearchParams();
    const { result: next } = renderHook(() => useTransactionFilters(props));
    expect(next.current.filterState.institutionIds).toEqual(['gone']);
    expect(next.current.filterAccountStatus).toBe('closed');
    expect(localStorage.getItem('transactions.filter.accountStatus')).toBe('"active"');
  });

  it('lists nothing, never everything, for a report whose accounts match nothing', () => {
    mockSearchParams = new URLSearchParams(`accountIds=${NO_ACCOUNT_ID}`);
    const accounts = [{ id: 'a1', name: 'A', isClosed: false }];
    const { result } = renderHook(() => useTransactionFilters({ ...defaultOptions, accounts } as any));
    expect(result.current.filterAccountIds).toEqual([NO_ACCOUNT_ID]);
  });

  it('still forgets the reader\'s own deleted payee beside a saved account filter', () => {
    mockSearchParams = new URLSearchParams('payeeIds=p1');
    const accounts = [{ id: 'a1', name: 'A', isClosed: false }];
    const props = { ...defaultOptions, accounts, payees: [{ id: 'p1', name: 'A', isActive: true }] } as any;
    const { result, rerender } = renderHook((p: any) => useTransactionFilters(p), { initialProps: props });
    act(() => result.current.applyAccountFilter({}, ['a1']));
    expect(result.current.filterPayeeIds).toEqual(['p1']);
    rerender({ ...props, payees: [{ id: 'p2', name: 'B', isActive: true }], accounts: [{ ...accounts[0], id: 'a2' }] });
    expect(result.current.filterPayeeIds).toEqual([]);
    expect(result.current.filterAccountIds).toEqual(['a1']);
  });

  it('gives the reader\'s own Show Accounts back when a saved account filter is taken off', () => {
    localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('active'));
    mockSearchParams = new URLSearchParams('payeeIds=p1');
    const { result, unmount } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.applyAccountFilter({}, ['a1']));
    expect(result.current.filterAccountStatus).toBe('');
    act(() => result.current.removeAccountFilter());
    expect(result.current.filterState).toMatchObject({ accountIds: [], payeeIds: ['p1'], fromSaved: false });
    expect(result.current.filterAccountStatus).toBe('active');
    unmount();
    mockSearchParams = new URLSearchParams();
    const { result: next } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(next.current.filterAccountStatus).toBe('active');
  });

  it('leaves a Sankey flow whose accounts the saved account filter is not among', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    const flow = { node: 'income', accountIds: ['a1', 'a2'] } as any;
    act(() => result.current.setSankeyFlow(flow));
    act(() => result.current.applyAccountFilter({}, ['a1']));
    expect(result.current.sankeyFlow).toEqual(flow);
    act(() => result.current.applyAccountFilter({}, ['a1', 'c1']));
    expect(result.current.sankeyFlow).toBeUndefined();
  });

  it('forgets a deleted institution, but never a saved filter\'s last one', () => {
    const institutions = [{ id: 'north', name: 'North' }];
    // A joint account can be with an institution only its owner lists.
    const accounts = [{ id: 'a1', name: 'A', isClosed: false, institutionId: 'theirs' }];
    const props = { ...defaultOptions, institutions, accounts } as any;
    mockSearchParams = new URLSearchParams('institutionIds=gone,theirs,north');
    const { result } = renderHook(() => useTransactionFilters(props));
    expect(result.current.filterState.institutionIds).toEqual(['theirs', 'north']);

    mockSearchParams = new URLSearchParams('institutionIds=gone');
    const { result: remembered } = renderHook(() => useTransactionFilters(props));
    expect(remembered.current.filterState.institutionIds).toEqual([]);

    mockSearchParams = new URLSearchParams('institutionIds=gone&fromSaved=yes');
    const { result: saved } = renderHook(() => useTransactionFilters(props));
    expect(saved.current.filterState.institutionIds).toEqual(['gone']);

    // A list that is empty may be one that failed to load.
    mockSearchParams = new URLSearchParams('institutionIds=gone');
    const { result: unknown } = renderHook(() => useTransactionFilters({ ...props, institutions: [] }));
    expect(unknown.current.filterState.institutionIds).toEqual(['gone']);
  });

  it('stops treating the filters as a saved one\'s once none of its records is left', () => {
    mockSearchParams = new URLSearchParams('payeeIds=p1,p2&categoryIds=cat-food&fromSaved=yes');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.patchFilters({ startDate: '2024-01-01', payeeIds: ['p1'] }));
    expect(result.current.filterState.fromSaved).toBe(true);
    act(() => result.current.handlePayeeFilterClick('p9'));
    expect(result.current.filterState.fromSaved).toBe(true);
    act(() => result.current.removeFilter('category'));
    // p9 was the reader's own choice, so nothing saved is left to protect.
    expect(result.current.filterState.fromSaved).toBe(true);
    act(() => result.current.handlePayeeFilterClick('p8'));
    expect(result.current.filterState.fromSaved).toBe(false);
  });

  it('keeps a saved filter\'s Show Accounts in the URL and out of the saved choice', () => {
    localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('active'));
    mockSearchParams = new URLSearchParams('payeeIds=p1');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.updateUrl(1));
    act(() =>
      result.current.applyFilterSet(
        { ...EMPTY_TRANSACTION_FILTERS, accountTypes: ['SAVINGS'], fromSaved: true },
        'closed',
      ),
    );
    expect(result.current.filterAccountStatus).toBe('closed');
    expect(localStorage.getItem('transactions.filter.accountStatus')).toBe('"active"');
    act(() => result.current.updateUrl(1, true));
    const link = String(mockPush.mock.calls.at(-1)?.[0]);
    expect(link).toContain('accountStatus=closed');

    // Back to the filters before it, then Forward to it again.
    const visit = (url: string) =>
      act(() => {
        window.history.pushState({}, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    visit('/transactions?payeeIds=p1');
    expect(result.current.filterAccountStatus).toBe('active');
    visit(link);
    expect(result.current.filterAccountStatus).toBe('closed');
  });

  describe('Show Accounts of a saved filter, over the reader\'s own', () => {
    const own = () => localStorage.getItem('transactions.filter.accountStatus');
    const visit = (query = '') => {
      mockSearchParams = new URLSearchParams(query);
      return renderHook(() => useTransactionFilters(defaultOptions));
    };
    const withClosed = () => {
      localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('active'));
      const view = visit();
      act(() =>
        view.result.current.applyFilterSet(
          { ...EMPTY_TRANSACTION_FILTERS, payeeIds: ['p1'], fromSaved: true },
          'closed',
        ),
      );
      return view;
    };

    it('comes back with the filter on the next visit', () => {
      withClosed().unmount();
      const { result, unmount } = visit();
      expect(result.current.filterPayeeIds).toEqual(['p1']);
      expect(result.current.filterAccountStatus).toBe('closed');
      expect(own()).toBe('"active"');

      // The reader's own choice from here on, so nothing is left over it.
      act(() => result.current.setFilterAccountStatus('active'));
      unmount();
      expect(visit().result.current.filterAccountStatus).toBe('active');
    });

    it('is not remembered for a link, whose choice is for one visit', () => {
      localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('active'));
      visit('payeeIds=p1&accountStatus=closed').unmount();
      expect(visit().result.current.filterAccountStatus).toBe('active');
    });

    it('goes with Clear all, which leaves the reader\'s own alone, and comes back with Undo', () => {
      const { result, unmount } = withClosed();
      act(() => result.current.clearFilters());
      expect(result.current.filterAccountStatus).toBe('');
      expect(own()).toBe('"active"');
      act(() => result.current.undoClearFilters());
      expect(result.current.filterAccountStatus).toBe('closed');
      expect(own()).toBe('"active"');

      act(() => result.current.clearFilters());
      unmount();
      expect(visit().result.current.filterAccountStatus).toBe('active');
    });

    it('goes with its chip, and stays off while the rest of the filter is on', () => {
      const { result, unmount } = withClosed();
      act(() => result.current.removeFilter('accounts'));
      expect(result.current.filterAccountStatus).toBe('');
      expect(own()).toBe('"active"');
      unmount();
      const again = visit();
      expect(again.result.current.filterAccountStatus).toBe('');
      // With its last filter gone there is no saved filter left to remember.
      act(() => again.result.current.removeFilter('payee'));
      again.unmount();
      expect(visit().result.current.filterAccountStatus).toBe('active');
    });

    it('goes when a link replaces the filters it came with', () => {
      const payee = '11111111-1111-4111-8111-111111111111';
      const { result, rerender } = withClosed();
      mockSearchParams = new URLSearchParams(`payeeId=${payee}`);
      rerender();
      expect(result.current.filterPayeeIds).toEqual([payee]);
      expect(result.current.filterAccountStatus).toBe('active');

      act(() => result.current.applyFilterSet(EMPTY_TRANSACTION_FILTERS, 'closed'));
      mockSearchParams = new URLSearchParams('targetTransactionId=22222222-2222-4222-8222-222222222222');
      rerender();
      expect(result.current.filterAccountStatus).toBe('active');
    });
  });

  it('counts what replaced the filters from outside, and nothing the reader did to them', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    const before = result.current.outsideReplacements;
    act(() => result.current.applyFilterSet({ ...EMPTY_TRANSACTION_FILTERS, payeeIds: ['p1'] }, ''));
    act(() => result.current.patchFilters({ tagIds: ['t1'] }));
    act(() => result.current.clearFilters());
    act(() => result.current.undoClearFilters());
    expect(result.current.outsideReplacements).toBe(before);

    act(() => {
      window.history.pushState({}, '', '/transactions?payeeIds=p2');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(result.current.outsideReplacements).toBe(before + 1);
    act(() => {
      window.dispatchEvent(new CustomEvent('transactions:applyHeaderSearch', { detail: { term: 'rent' } }));
    });
    expect(result.current.outsideReplacements).toBe(before + 2);
  });

  it('forgets a saved filter\'s unknown ids while acting for another person', () => {
    useAuthStore.setState({ actingAsUserId: 'owner' });
    mockSearchParams = new URLSearchParams('payeeIds=mine&fromSaved=yes');
    const initial = { ...defaultOptions, payees: [{ id: 'p1', name: 'A', isActive: true }] } as any;
    const { result } = renderHook(() => useTransactionFilters(initial));
    expect(result.current.filterPayeeIds).toEqual([]);
    act(() => useAuthStore.setState({ actingAsUserId: null }));
  });

  it('removes invalid selected payee IDs when payees list changes', () => {
    mockSearchParams = new URLSearchParams('payeeIds=missing,p1');
    const initial = { ...defaultOptions, payees: [{ id: 'p1', name: 'A', isActive: true } as any] } as any;
    const { result, rerender } = renderHook(
      (props: any) => useTransactionFilters(props),
      { initialProps: initial },
    );
    rerender(initial);
    expect(result.current.filterPayeeIds).toEqual(['p1']);
  });

  it('removes invalid selected tag IDs when tags list changes', () => {
    mockSearchParams = new URLSearchParams('tagIds=missing,t1');
    const initial = { ...defaultOptions, tags: [{ id: 't1', name: 'X' } as any] } as any;
    const { result, rerender } = renderHook(
      (props: any) => useTransactionFilters(props),
      { initialProps: initial },
    );
    rerender(initial);
    expect(result.current.filterTagIds).toEqual(['t1']);
  });

  it('removes invalid selected category IDs (preserving special ones)', () => {
    mockSearchParams = new URLSearchParams('categoryIds=missing,uncategorized');
    const initial = { ...defaultOptions, categories: [] as any[] } as any;
    const { result, rerender } = renderHook(
      (props: any) => useTransactionFilters(props),
      { initialProps: initial },
    );
    // categories.length === 0 → effect early-returns
    rerender({ ...defaultOptions, categories: [{ id: 'c1', name: 'X', parentId: null } as any] } as any);
    expect(result.current.filterCategoryIds).toEqual(['uncategorized']);
  });
});

describe('useTransactionFilters - URL update', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
    localStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  // The page re-syncs the URL on every load. A replace to the URL it is already
  // on is a server round trip that a full-page navigation away can cancel, and
  // Next answers that by hard-loading this page over the navigation.
  it('does not navigate when the URL is already the one it would write', () => {
    window.history.replaceState({}, '', '/transactions?search=foo');
    mockSearchParams = new URLSearchParams('search=foo');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.updateUrl(1);
      result.current.updateUrl(1, true);
    });
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();

    act(() => result.current.setFilterSearch('bar'));
    act(() => result.current.updateUrl(1));
    expect(mockReplace).toHaveBeenCalledWith('/transactions?search=bar', { scroll: false });
  });

  it('writes every filter to the URL, and reads the same filters back from it', () => {
    const query =
      'accountIds=a1&institutionIds=i1&accountTypes=CHEQUING&taxAdvantaged=yes&categoryIds=cat-food' +
      '&payeeIds=p1&tagIds=t1&startDate=2024-01-01&endDate=2024-12-31&search=foo&amountFrom=1' +
      '&amountTo=5&amountDirection=out&statuses=VOID&originalCurrencyCodes=USD&tagKey=trip' +
      '&tagKeyOp=contains&tagKeyValue=ro&hasAttachments=yes';
    mockSearchParams = new URLSearchParams(query);
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.updateUrl(2));
    const url = new URL(mockReplace.mock.calls[0][0], 'http://localhost');
    expect(url.searchParams.get('page')).toBe('2');
    url.searchParams.delete('page');
    expect(Object.fromEntries(url.searchParams)).toEqual(
      Object.fromEntries(new URLSearchParams(query)),
    );
    expect(filtersFromParams(url.searchParams)).toEqual(result.current.filterState);
  });

  it('uses router.push when push=true', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.updateUrl(1, true));
    expect(mockPush).toHaveBeenCalledWith('/transactions', { scroll: false });
  });

  it('pushes, not replaces, a change made while its own push is still on the way', () => {
    window.history.replaceState({}, '', '/transactions?accountIds=a1&startDate=2024-01-01');
    mockSearchParams = new URLSearchParams('accountIds=a1&startDate=2024-01-01');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.handleTransferClick('a2', 'tx-1'));
    act(() => result.current.updateUrl(1, true));
    expect(mockPush).toHaveBeenLastCalledWith('/transactions?accountIds=a2', { scroll: false });

    // The same URL again has nothing to add; the row's page does. A replace here
    // would drop the push and overwrite the filters Back should return to.
    act(() => result.current.updateUrl(1));
    expect(mockPush).toHaveBeenCalledTimes(1);
    act(() => result.current.updateUrl(2));
    expect(mockPush).toHaveBeenLastCalledWith('/transactions?page=2&accountIds=a2', { scroll: false });
    expect(mockReplace).not.toHaveBeenCalled();

    // Once it has landed, a page change replaces as ever.
    window.history.replaceState({}, '', '/transactions?page=2&accountIds=a2');
    act(() => result.current.updateUrl(1));
    expect(mockReplace).toHaveBeenLastCalledWith('/transactions?accountIds=a2', { scroll: false });
  });

  it('forgets a push once it has landed, so a later visit to the URL it left is written', () => {
    window.history.replaceState({}, '', '/transactions');
    const { result, rerender } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.handleTransferClick('a2', 'tx-1'));
    act(() => result.current.updateUrl(1, true));
    expect(mockPush).toHaveBeenCalledTimes(1);

    window.history.replaceState({}, '', '/transactions?accountIds=a2');
    mockSearchParams = new URLSearchParams('accountIds=a2');
    rerender();

    // The header's Transactions link: the bare URL over the filter still on.
    window.history.replaceState({}, '', '/transactions');
    mockSearchParams = new URLSearchParams();
    rerender();
    act(() => result.current.updateUrl(1));
    expect(mockReplace).toHaveBeenLastCalledWith('/transactions?accountIds=a2', { scroll: false });
  });

  it('initializes hasAttachments from the URL and counts it as active', () => {
    mockSearchParams = new URLSearchParams('hasAttachments=no');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterHasAttachments).toBe('no');
    expect(result.current.activeFilterCount).toBe(1);
  });

  it('ignores an invalid hasAttachments URL value', () => {
    mockSearchParams = new URLSearchParams('hasAttachments=maybe');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterHasAttachments).toBe('');
  });
});

describe('useTransactionFilters - filter handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
    localStorage.clear();
  });

  it('handleArrayFilterChange marks filter change and applies value', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    const setter = vi.fn();
    act(() => {
      result.current.handleArrayFilterChange(setter, ['a1']);
    });
    expect(setter).toHaveBeenCalledWith(['a1']);
    expect(result.current.isFilterChange.current).toBe(true);
  });

  it('handleFilterChange marks filter change', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    const setter = vi.fn();
    act(() => {
      result.current.handleFilterChange(setter, 'foo');
    });
    expect(setter).toHaveBeenCalledWith('foo');
  });

  it('handleSearchChange updates input immediately and debounces filter', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.handleSearchChange('hello');
    });
    expect(result.current.searchInput).toBe('hello');
    expect(result.current.filterSearch).toBe('');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current.filterSearch).toBe('hello');
    vi.useRealTimers();
  });

  it('does not mark a filter change when the text ends as the search in force', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.handleSearchChange('a'));
    act(() => result.current.handleSearchChange(''));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    // The mark would send the next page click to page 1.
    expect(result.current.isFilterChange.current).toBe(false);
    vi.useRealTimers();
  });

  it('handleSearchChange clears prior debounce timer on rapid input', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.handleSearchChange('a');
    });
    act(() => {
      result.current.handleSearchChange('ab');
    });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current.filterSearch).toBe('ab');
    vi.useRealTimers();
  });

  it('handleCategoryClick sets the category and keeps every other filter', () => {
    localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('active'));
    mockSearchParams = new URLSearchParams('accountIds=acc-1&payeeIds=p1&startDate=2024-01-01');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.handleCategoryClick('cat-x');
    });
    expect(result.current.filterCategoryIds).toEqual(['cat-x']);
    expect(result.current.filterAccountIds).toEqual(['acc-1']);
    expect(result.current.filterPayeeIds).toEqual(['p1']);
    expect(result.current.filterStartDate).toBe('2024-01-01');
    expect(result.current.filterAccountStatus).toBe('active');
  });

  it('handleDateFilterClick sets start and end to same date and timePeriod=custom', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.handleDateFilterClick('2024-06-01');
    });
    expect(result.current.filterStartDate).toBe('2024-06-01');
    expect(result.current.filterEndDate).toBe('2024-06-01');
    expect(result.current.filterTimePeriod).toBe('custom');
  });

  it('handleAccountFilterClick sets accountIds and keeps the Show Accounts choice', () => {
    localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('closed'));
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.handleAccountFilterClick('acc-1');
    });
    expect(result.current.filterAccountIds).toEqual(['acc-1']);
    expect(result.current.filterAccountStatus).toBe('closed');
  });

  it('handlePayeeFilterClick sets payeeIds', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.handlePayeeFilterClick('p1');
    });
    expect(result.current.filterPayeeIds).toEqual(['p1']);
  });

  it('handleTagFilterClick sets tagIds', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.handleTagFilterClick('t1');
    });
    expect(result.current.filterTagIds).toEqual(['t1']);
  });

  it('handleTransferClick sets target tx ref and account', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.handleTransferClick('linked-acc', 'tx-1');
    });
    expect(result.current.filterAccountIds).toEqual(['linked-acc']);
    expect(result.current.targetTransactionIdRef.current).toBe('tx-1');
  });

  it('handleTransferClick highlights the row and drops every filter that could hide it', () => {
    mockSearchParams = new URLSearchParams({
      accountIds: 'a1',
      startDate: '2024-01-01',
      endDate: '2024-01-31',
      categoryIds: 'c1',
      search: 'coffee',
    });
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.handleTransferClick('linked-acc', 'tx-1');
    });
    expect(result.current.highlightTransactionId).toBe('tx-1');
    expect(result.current.filterState).toEqual({
      ...EMPTY_TRANSACTION_FILTERS,
      accountIds: ['linked-acc'],
    });
    expect(result.current.searchInput).toBe('');
    // The reader's own change, so Back returns to the filters they had.
    expect(result.current.isFilterChange.current).toBe(true);
  });

  it('handleTransferClick drops the Sankey node filter, which never lists the other leg', () => {
    mockSearchParams = new URLSearchParams({
      flowNode: 'class:savings',
      flowAccountIds: '11111111-1111-4111-8111-111111111111',
    });
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.sankeyFlow).toBeDefined();
    act(() => {
      result.current.handleTransferClick('linked-acc', 'tx-1');
    });
    expect(result.current.sankeyFlow).toBeUndefined();
    expect(result.current.filterAccountIds).toEqual(['linked-acc']);
  });

  it('clearFilters clears every filter, saved ones and Show Accounts included, as one undoable step', () => {
    localStorage.setItem('transactions.filter.accountIds', JSON.stringify(['a1']));
    localStorage.setItem('transactions.filter.search', 'coffee');
    localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('active'));
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.canUndoClear).toBe(false);
    act(() => {
      result.current.clearFilters();
    });
    expect(result.current.filterAccountIds).toEqual([]);
    expect(result.current.filterSearch).toBe('');
    expect(result.current.filterAccountStatus).toBe('');
    expect(result.current.activeFilterCount).toBe(0);
    expect(JSON.parse(localStorage.getItem('transactions.filter.accountIds')!)).toEqual([]);
    // The reader's own change, so Back returns to the filters too.
    expect(result.current.isFilterChange.current).toBe(true);

    expect(result.current.canUndoClear).toBe(true);
    act(() => {
      result.current.undoClearFilters();
    });
    expect(result.current.filterAccountIds).toEqual(['a1']);
    expect(result.current.searchInput).toBe('coffee');
    expect(result.current.filterAccountStatus).toBe('active');
    expect(result.current.canUndoClear).toBe(false);
  });

  it('Undo brings a link\'s Show Accounts back as the link\'s, not as the saved choice', () => {
    localStorage.setItem('transactions.filter.accountStatus', JSON.stringify('active'));
    mockSearchParams = new URLSearchParams('payeeIds=p1&accountStatus=closed');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.clearFilters());
    act(() => result.current.undoClearFilters());
    expect(result.current.filterAccountStatus).toBe('closed');
    expect(localStorage.getItem('transactions.filter.accountStatus')).toBe('"active"');
    mockReplace.mockClear();
    act(() => result.current.updateUrl(1));
    expect(mockReplace.mock.calls.at(-1)?.[0]).toContain('accountStatus=closed');
  });

  it('stops offering Undo once another filter is set', () => {
    mockSearchParams = new URLSearchParams('payeeIds=p1');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.clearFilters());
    expect(result.current.canUndoClear).toBe(true);
    act(() => result.current.handleTagFilterClick('t1'));
    expect(result.current.canUndoClear).toBe(false);
  });

  it('removeFilter takes one filter off and leaves the rest', () => {
    mockSearchParams = new URLSearchParams(
      'accountTypes=SAVINGS&accountStatus=active&amountFrom=5&amountDirection=out&payeeIds=p1',
    );
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.activeFilterNames).toEqual(['accounts', 'amount', 'payee']);
    act(() => result.current.removeFilter('amount'));
    expect(result.current.activeFilterNames).toEqual(['accounts', 'payee']);
    act(() => result.current.removeFilter('accounts'));
    expect(result.current.activeFilterNames).toEqual(['payee']);
    expect(result.current.filterAccountStatus).toBe('');
  });

  it('applyTypedFilter sets the filter the text named and drops the text, even one still waiting', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.handleSearchChange('cost'));
    act(() => result.current.applyTypedFilter({ payeeIds: ['costco'] }));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current.filterPayeeIds).toEqual(['costco']);
    expect(result.current.searchInput).toBe('');
    expect(result.current.filterSearch).toBe('');
    vi.useRealTimers();
  });

  it('submitSearch searches at once instead of waiting for the debounce', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.handleSearchChange('cost'));
    expect(result.current.filterSearch).toBe('');
    act(() => result.current.submitSearch());
    expect(result.current.filterSearch).toBe('cost');
  });

  it('clearFilters resets searchInput and cancels pending debounced search', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.handleSearchChange('hello');
    });
    expect(result.current.searchInput).toBe('hello');
    act(() => {
      result.current.clearFilters();
    });
    expect(result.current.searchInput).toBe('');
    expect(result.current.filterSearch).toBe('');
    // Pending debounce must not re-apply the cleared value
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current.filterSearch).toBe('');
    vi.useRealTimers();
  });

  it('goToPage updates currentPage', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.goToPage(5);
    });
    expect(result.current.currentPage).toBe(5);
  });
});

describe('useTransactionFilters - popstate handler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
    localStorage.clear();
  });

  it('updates filter state when popstate fires with new URL', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    // Simulate popstate
    act(() => {
      window.history.pushState({}, '', '/transactions?accountIds=acc-1&search=hello&startDate=2024-01-01&page=2');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(result.current.filterAccountIds).toEqual(['acc-1']);
    expect(result.current.filterSearch).toBe('hello');
    expect(result.current.filterStartDate).toBe('2024-01-01');
    expect(result.current.currentPage).toBe(2);
    expect(result.current.filterTimePeriod).toBe('custom');
  });

  it('leaves the filters alone when a closing dialog pops an entry with the same query', () => {
    window.history.replaceState({}, '', '/transactions');
    mockSearchParams = new URLSearchParams('accountIds=a1&startDate=2024-01-01&endDate=2024-01-31');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.updateUrl(1));
    const state = result.current.filterState;
    act(() => {
      window.history.pushState({}, '', '/transactions?accountIds=a1&startDate=2024-01-01&endDate=2024-01-31');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    // The same object, so the page's load effect has nothing to run for.
    expect(result.current.filterState).toBe(state);
  });

  it('follows Back when the router has already caught up with the popped URL', () => {
    // A browser can commit the popped URL before this listener runs, so
    // `useSearchParams` answers with the entry being returned to. Comparing
    // with that read every Back as a closing dialog and changed nothing.
    mockSearchParams = new URLSearchParams('search=bravo');
    const { result, rerender } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => result.current.updateUrl(1));
    act(() => {
      window.history.pushState({}, '', '/transactions?search=alpha');
      mockSearchParams = new URLSearchParams('search=alpha');
    });
    rerender();
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(result.current.filterSearch).toBe('alpha');
    expect(result.current.searchInput).toBe('alpha');
  });

  it('follows a quick Back then Forward, before the router has caught up with the first', () => {
    // The router applies a popped URL in a transition, so `useSearchParams`
    // still answers with B through both pops.
    mockSearchParams = new URLSearchParams('search=bravo');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      window.history.pushState({}, '', '/transactions?search=alpha');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(result.current.filterSearch).toBe('alpha');
    act(() => {
      window.history.pushState({}, '', '/transactions?search=bravo');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(result.current.filterSearch).toBe('bravo');
  });

  it('clears filters on popstate to /transactions with no params', () => {
    mockSearchParams = new URLSearchParams('search=hello');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      window.history.pushState({}, '', '/transactions');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(result.current.filterAccountIds).toEqual([]);
    expect(result.current.filterSearch).toBe('');
    expect(result.current.currentPage).toBe(1);
  });
});

describe('useTransactionFilters - filter persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
    localStorage.clear();
  });

  it('persists filterAccountStatus to localStorage', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.setFilterAccountStatus('active');
    });
    expect(localStorage.getItem('transactions.filter.accountStatus')).toBe('"active"');
  });

  it('persists filterStatuses to localStorage', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.setFilterStatuses(['UNRECONCILED' as any, 'CLEARED' as any]);
    });
    expect(localStorage.getItem('transactions.filter.statuses')).toBe(
      JSON.stringify(['UNRECONCILED', 'CLEARED']),
    );
  });

  it('includes statuses in updateUrl output and counts them in activeFilterCount', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.setFilterStatuses(['RECONCILED' as any, 'VOID' as any]);
    });
    expect(result.current.activeFilterCount).toBe(1);

    act(() => result.current.updateUrl(1));
    expect(mockReplace).toHaveBeenCalled();
    expect(mockReplace.mock.calls[0][0]).toContain('statuses=RECONCILED%2CVOID');
  });

  it('clearFilters resets filterStatuses', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.setFilterStatuses(['CLEARED' as any]);
    });
    expect(result.current.filterStatuses).toEqual(['CLEARED']);
    act(() => {
      result.current.clearFilters();
    });
    expect(result.current.filterStatuses).toEqual([]);
  });
});

describe('useTransactionFilters - header search event', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams = new URLSearchParams();
    localStorage.clear();
  });

  it('clears every filter, switches to all-accounts, and sets the search term', () => {
    // Pre-populate state to verify it gets cleared.
    mockSearchParams = new URLSearchParams(
      'accountIds=acc-1&categoryIds=cat-food&payeeIds=p-1&tagIds=t-1&startDate=2026-01-01&endDate=2026-12-31&amountFrom=10&amountTo=100',
    );
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      result.current.setFilterAccountStatus('active');
    });

    expect(result.current.filterAccountIds).toEqual(['acc-1']);
    expect(result.current.filterCategoryIds).toEqual(['cat-food']);
    expect(result.current.filterAccountStatus).toBe('active');

    act(() => {
      window.dispatchEvent(
        new CustomEvent('transactions:applyHeaderSearch', { detail: { term: 'walmart' } }),
      );
    });

    expect(result.current.filterAccountIds).toEqual([]);
    expect(result.current.filterCategoryIds).toEqual([]);
    expect(result.current.filterPayeeIds).toEqual([]);
    expect(result.current.filterTagIds).toEqual([]);
    expect(result.current.filterStartDate).toBe('');
    expect(result.current.filterEndDate).toBe('');
    expect(result.current.filterTimePeriod).toBe('');
    expect(result.current.filterAmountFrom).toBe('');
    expect(result.current.filterAmountTo).toBe('');
    expect(result.current.filterStatuses).toEqual([]);
    expect(result.current.filterAccountStatus).toBe('');
    expect(result.current.filterSearch).toBe('walmart');
    expect(result.current.searchInput).toBe('walmart');
    expect(result.current.currentPage).toBe(1);
    expect(result.current.isFilterChange.current).toBe(true);
  });

  it('trims whitespace from the dispatched term', () => {
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    act(() => {
      window.dispatchEvent(
        new CustomEvent('transactions:applyHeaderSearch', { detail: { term: '  rent  ' } }),
      );
    });
    expect(result.current.filterSearch).toBe('rent');
    expect(result.current.searchInput).toBe('rent');
  });
});

describe('useTransactionFilters - named periods', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-28T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves a saved period against today, not the day it was saved', () => {
    localStorage.setItem('transactions.filter.timePeriod', 'month_to_date');
    localStorage.setItem('transactions.filter.startDate', '2026-11-01');
    localStorage.setItem('transactions.filter.endDate', '2026-11-14');
    mockSearchParams = new URLSearchParams();
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterTimePeriod).toBe('month_to_date');
    expect(result.current.filterStartDate).toBe('2026-12-01');
    expect(result.current.filterEndDate).toBe('2026-12-28');
  });

  it('keeps the period in the link, and dates typed by hand end it', () => {
    mockSearchParams = new URLSearchParams('timePeriod=last_month&startDate=2026-05-01&endDate=2026-05-31');
    const { result } = renderHook(() => useTransactionFilters(defaultOptions));
    expect(result.current.filterStartDate).toBe('2026-11-01');
    act(() => result.current.updateUrl(1));
    expect(mockReplace.mock.calls.at(-1)?.[0]).toContain('timePeriod=last_month&startDate=2026-11-01');

    act(() => result.current.setFilterEndDate('2026-11-20'));
    expect(result.current.filterTimePeriod).toBe('custom');
    expect(result.current.filterEndDate).toBe('2026-11-20');
  });
});
