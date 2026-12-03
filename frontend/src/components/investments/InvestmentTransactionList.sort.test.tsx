import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@/test/render';
import { InvestmentTransactionList } from './InvestmentTransactionList';
import { TransactionStatus } from '@/types/transaction';
import { useDensityStore } from '@/store/densityStore';
import { usePreferencesStore } from '@/store/preferencesStore';
import type { InvestmentTransactionSort } from '@/lib/investment-transaction-sort';

/**
 * The brokerage register's sortable columns (issue #2723): every column header
 * sorts where the surface passes a sort, the phone card and Pebble get the
 * same controls as a strip of chips, and what reads the rows' order (Folio's
 * date groups, the today divider) follows the order the rows came in.
 */

vi.mock('@/lib/investments', () => ({
  investmentsApi: { updateStatus: vi.fn().mockResolvedValue({}) },
}));

vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ formatDate: (d: string) => d, dateFormat: 'browser', datePattern: 'YYYY-MM-DD' }),
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
      formatQuantity: (n: number) => String(n),
      numberFormat: 'en-US',
    }),
  };
});

vi.mock('@/hooks/useExchangeRates', () => ({
  useExchangeRates: () => ({ defaultCurrency: 'CAD' }),
}));

const style = vi.hoisted(() => ({ value: 'standard' as 'standard' | 'folio' | 'pebble' }));
vi.mock('@/hooks/useUiStyle', async (orig) => ({
  ...(await orig<typeof import('@/hooks/useUiStyle')>()),
  useUiStyle: () => style.value,
}));

vi.mock('@/hooks/useFinancialToday', () => ({
  useFinancialToday: () => '2024-01-16',
}));

const PHONE_QUERY = '(max-width: 639px)';
const originalMatchMedia = window.matchMedia;
function setPhoneViewport(isPhone: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: isPhone && query === PHONE_QUERY,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

function makeTx(overrides: Record<string, unknown> = {}): any {
  return {
    id: 't1',
    action: 'BUY',
    transactionDate: '2024-01-15',
    accountId: 'a1',
    security: { symbol: 'AAPL', name: 'Apple Inc.', currencyCode: 'CAD' },
    quantity: 10,
    price: 150,
    totalAmount: 1500,
    status: TransactionStatus.UNRECONCILED,
    ...overrides,
  };
}

// A future trade, then two past ones: newest first, as the date sort returns.
const ROWS = [
  makeTx({ id: 'f', transactionDate: '2024-01-20' }),
  makeTx({ id: 'a', transactionDate: '2024-01-15' }),
  makeTx({ id: 'b', transactionDate: '2024-01-10', security: { symbol: 'MSFT', name: 'Microsoft', currencyCode: 'CAD' } }),
];

function renderList(props: {
  sort?: InvestmentTransactionSort;
  rowsSort?: InvestmentTransactionSort;
  onSortChange?: (field: string) => void;
  transactions?: any[];
} = {}) {
  const { transactions = ROWS, ...rest } = props;
  return render(
    <InvestmentTransactionList
      transactions={transactions}
      accounts={[{ id: 'a1', name: 'Questrade' } as any]}
      isLoading={false}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      {...rest}
    />,
  );
}

/** A header's label without the sort arrow `SortIcon` draws beside it. */
const label = (th: HTMLElement) => (th.textContent ?? '').replace(/[\u2191\u2193\u2195]/g, '').trim();

const DATE_DESC: InvestmentTransactionSort = { field: 'date', direction: 'desc' };
const SYMBOL_ASC: InvestmentTransactionSort = { field: 'symbol', direction: 'asc' };

beforeEach(() => {
  localStorage.clear();
  useDensityStore.setState({ densities: { investments: 'normal' } });
  usePreferencesStore.setState({ preferences: null } as any);
});

afterEach(() => {
  style.value = 'standard';
  window.matchMedia = originalMatchMedia;
});

describe('the brokerage register on a surface that sorts', () => {
  it('makes every column header a sort control and marks the one in force', () => {
    renderList({ sort: SYMBOL_ASC, onSortChange: vi.fn() });
    const headers = screen.getAllByRole('columnheader').filter((th) => th.hasAttribute('aria-sort'));
    expect(headers.map(label)).toEqual([
      'Date', 'Account', 'Action', 'Symbol', 'Shares', 'Price', 'Fees/Taxes', 'Total', 'Status',
    ]);
    expect(screen.getByRole('columnheader', { name: /Symbol/ })).toHaveAttribute('aria-sort', 'ascending');
    expect(screen.getByRole('columnheader', { name: /^Date/ })).toHaveAttribute('aria-sort', 'none');
  });

  it('sorts by a structural column and by a hideable one from a plain click', () => {
    const onSortChange = vi.fn();
    renderList({ sort: DATE_DESC, onSortChange });
    fireEvent.click(screen.getByRole('columnheader', { name: /Symbol/ }));
    expect(onSortChange).toHaveBeenCalledWith('symbol');
    // A hideable header sorts through the press handlers, which also open the
    // "Hide column" sheet on a long press.
    const total = screen.getByRole('columnheader', { name: /Shares/ });
    fireEvent.mouseDown(total);
    fireEvent.mouseUp(total);
    fireEvent.click(total);
    expect(onSortChange).toHaveBeenCalledWith('shares');
  });

  it('draws the today divider only while the rows run in date order', () => {
    const { unmount } = renderList({ sort: DATE_DESC, rowsSort: DATE_DESC, onSortChange: vi.fn() });
    expect(screen.getByText('Today')).toBeInTheDocument();
    unmount();

    renderList({ sort: SYMBOL_ASC, rowsSort: SYMBOL_ASC, onSortChange: vi.fn() });
    expect(screen.queryByText('Today')).not.toBeInTheDocument();
  });

  it('puts the divider where an oldest-first page crosses today', () => {
    const oldestFirst = [...ROWS].reverse();
    const { container } = renderList({
      transactions: oldestFirst,
      sort: { field: 'date', direction: 'asc' },
      rowsSort: { field: 'date', direction: 'asc' },
      onSortChange: vi.fn(),
    });
    const rows = Array.from(container.querySelectorAll('tbody tr'));
    const dividerIndex = rows.findIndex((row) => row.textContent?.includes('Today'));
    // b (Jan 10), a (Jan 15), divider, f (Jan 20).
    expect(dividerIndex).toBe(2);
  });

  it('reads the order the rows came in, not the header a click has just moved', () => {
    renderList({ sort: SYMBOL_ASC, rowsSort: DATE_DESC, onSortChange: vi.fn() });
    expect(screen.getByText('Today')).toBeInTheDocument();
  });
});

describe('the brokerage register on a surface that does not sort', () => {
  it('keeps plain headers', () => {
    renderList();
    expect(screen.getByRole('columnheader', { name: 'Symbol' })).not.toHaveAttribute('aria-sort');
  });

  it('draws no column header on a phone', () => {
    setPhoneViewport(true);
    const { container } = renderList();
    expect(container.querySelector('thead')).toBeNull();
  });
});

describe('the sort controls on a phone and in Pebble', () => {
  it('come back as a strip of chips above the phone card', () => {
    setPhoneViewport(true);
    const onSortChange = vi.fn();
    renderList({ sort: DATE_DESC, onSortChange });
    const strip = screen.getByRole('row', { name: 'Sort by' });
    const chips = within(strip).getAllByRole('columnheader');
    expect(chips.map(label)).toEqual([
      'Date', 'Account', 'Action', 'Symbol', 'Shares', 'Price', 'Fees/Taxes', 'Total', 'Status',
    ]);
    fireEvent.click(within(strip).getByRole('columnheader', { name: /Total/ }));
    expect(onSortChange).toHaveBeenCalledWith('total');
  });

  it('leave a hidden column out of the strip', () => {
    setPhoneViewport(true);
    usePreferencesStore.setState({
      preferences: { hiddenTableColumns: { investmentRegister: ['price'] } } as any,
    });
    renderList({ sort: DATE_DESC, onSortChange: vi.fn() });
    const strip = screen.getByRole('row', { name: 'Sort by' });
    expect(within(strip).queryByRole('columnheader', { name: /Price/ })).toBeNull();
  });

  it('lead the Pebble day blocks', () => {
    style.value = 'pebble';
    const onSortChange = vi.fn();
    const { container } = renderList({ sort: DATE_DESC, onSortChange });
    const strip = container.querySelector('.ui-pebble-sortstrip');
    expect(strip).not.toBeNull();
    fireEvent.click(within(strip as HTMLElement).getByRole('columnheader', { name: /Action/ }));
    expect(onSortChange).toHaveBeenCalledWith('action');
  });
});

describe('Folio under a sort', () => {
  beforeEach(() => {
    style.value = 'folio';
  });

  it('groups by date with the date control leading the header while sorted by date', () => {
    const onSortChange = vi.fn();
    const { container } = renderList({ sort: DATE_DESC, rowsSort: DATE_DESC, onSortChange });
    expect(container.querySelectorAll('tbody th[scope="colgroup"]').length).toBeGreaterThan(0);
    const headers = screen.getAllByRole('columnheader').map(label);
    expect(headers).not.toContain('Date');
    // Account (drawn from `lg`), then Action, which is drawn at every width
    // and so carries the control, as Payee does on the cash register.
    expect(headers.slice(0, 2)).toEqual(['Account', 'Date Action']);
    fireEvent.click(screen.getByRole('button', { name: 'Date: ↓' }));
    expect(onSortChange).toHaveBeenCalledWith('date');
    // The date control does not also sort by Action.
    expect(onSortChange).toHaveBeenCalledTimes(1);
  });

  it('brings the Date column back in place of the groups under another sort', () => {
    const { container } = renderList({ sort: SYMBOL_ASC, rowsSort: SYMBOL_ASC, onSortChange: vi.fn() });
    expect(container.querySelectorAll('tbody th[scope="colgroup"]')).toHaveLength(0);
    expect(screen.getAllByRole('columnheader').map(label)).toContain('Date');
  });
});
