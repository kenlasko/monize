import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, screen, within, fireEvent, act } from '@/test/render';
import { TransactionList } from './TransactionList';
import { useDensityStore } from '@/store/densityStore';
import { useTransactionEntryStore } from '@/store/transactionEntryStore';
import { Transaction, TransactionStatus } from '@/types/transaction';
import { useHiddenColumnsStore } from '@/store/hiddenColumnsStore';
import { useAuthStore } from '@/store/authStore';

/**
 * The register under the Folio, Pebble and Money UI styles. Standard is
 * covered by the rest of the register's suite; these pin what each style
 * adds: Folio's date group rows, Payment / Deposit split and totals footer;
 * Pebble's day blocks and the selected-row inspector with the actions a row
 * already has; Money's Payment / Deposit split beside a Date column.
 */

const style = vi.hoisted(() => ({ value: 'standard' as 'standard' | 'folio' | 'pebble' | 'money' }));
// Counts the row figures (not the inspector's `display` one) drawn, so a test
// can tell which rows re-rendered.
const rowFigureRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/components/ui/MoneyFigure', async (orig) => {
  const actual = await orig<typeof import('@/components/ui/MoneyFigure')>();
  return {
    ...actual,
    MoneyFigure: (props: Parameters<typeof actual.MoneyFigure>[0]) => {
      if (!props.display) rowFigureRenders.count += 1;
      return actual.MoneyFigure(props);
    },
  };
});
vi.mock('@/hooks/useUiStyle', () => ({ useUiStyle: () => style.value }));
// A phone width, for the wrapped Folio card; the inspector stays lg-up.
const phone = vi.hoisted(() => ({ value: false }));
vi.mock('@/hooks/useIsMobile', async (orig) => ({
  ...(await orig<typeof import('@/hooks/useIsMobile')>()),
  useIsMobile: () => phone.value,
  useIsLgUp: () => true,
}));
vi.mock('@/lib/transactions', () => ({
  transactionsApi: { delete: vi.fn(), deleteTransfer: vi.fn(), updateStatus: vi.fn() },
}));
vi.mock('@/lib/investments', () => ({
  investmentsApi: { deleteTransaction: vi.fn() },
}));
// The Pebble inspector lists a row's attachments and warranties.
const mockAttachmentList = vi.hoisted(() => vi.fn());
vi.mock('@/lib/attachments', async (orig) => ({
  ...(await orig<typeof import('@/lib/attachments')>()),
  attachmentsApi: { list: mockAttachmentList },
}));
const mockWarrantyList = vi.hoisted(() => vi.fn());
vi.mock('@/lib/warranties', async (orig) => ({
  ...(await orig<typeof import('@/lib/warranties')>()),
  warrantiesApi: { list: mockWarrantyList },
}));
vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({
    dateFormat: 'browser',
    datePattern: 'YYYY-MM-DD',
    formatDate: (d: string) => d,
    formatDateWithoutYear: (d: Date | string) => String(d).slice(5),
  }),
}));
vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
    }),
  };
});

function makeTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 't1',
    userId: 'u',
    accountId: 'acc-1',
    account: { id: 'acc-1', name: 'Chequing', accountType: 'CHEQUING' } as any,
    transactionDate: '2024-01-15',
    payeeId: null,
    payeeName: 'Grocery Store',
    payee: null,
    categoryId: 'cat-1',
    category: { id: 'cat-1', name: 'Groceries', color: '#22c55e' } as any,
    amount: -50,
    currencyCode: 'CAD',
    exchangeRate: 1,
    originalAmount: null,
    originalCurrencyCode: null,
    description: 'Weekly shop',
    referenceNumber: null,
    status: TransactionStatus.UNRECONCILED,
    isCleared: false,
    isReconciled: false,
    isVoid: false,
    reconciledDate: null,
    isSplit: false,
    parentTransactionId: null,
    isTransfer: false,
    linkedTransactionId: null,
    createdAt: '2024-01-15T00:00:00Z',
    updatedAt: '2024-01-15T00:00:00Z',
    ...overrides,
  };
}

const rows = [
  makeTx({ id: 'a', transactionDate: '2024-01-16', amount: 200, payeeName: 'Employer', description: 'Pay' }),
  makeTx({ id: 'b', transactionDate: '2024-01-15', amount: -50 }),
  makeTx({ id: 'c', transactionDate: '2024-01-15', amount: -25, payeeName: 'Cafe', description: '' }),
];
const dateSort = { field: 'date', direction: 'desc' } as const;

function renderList(extra: Record<string, unknown> = {}) {
  return render(
    <TransactionList
      transactions={rows}
      isSingleAccountView
      startingBalance={1000}
      sort={dateSort}
      rowsSort={dateSort}
      onSortChange={vi.fn()}
      onEdit={vi.fn()}
      onDuplicate={vi.fn()}
      onDeleted={vi.fn()}
      {...extra}
    />,
  );
}

/**
 * The props `app/investments/page.tsx` hands its cash register when one cash
 * account is selected: its own density view, no sort (the rows arrive newest
 * first) and the response's seed (issue #2508).
 */
function renderInvestmentsCashRegister() {
  return render(
    <TransactionList
      densityView="investments"
      transactions={rows}
      onEdit={vi.fn()}
      onRefresh={vi.fn()}
      currentPage={1}
      totalPages={1}
      totalItems={rows.length}
      pageSize={25}
      onPageChange={vi.fn()}
      startingBalance={1000}
      isSingleAccountView
    />,
  );
}

describe('Standard', () => {
  beforeEach(() => {
    style.value = 'standard';
  });

  it('draws the single Amount column and a Date cell, with no group rows or footer', () => {
    const { container } = renderList();
    expect(container.querySelector('.ui-register')).toBeNull();
    expect(container.querySelector('th[scope="colgroup"]')).toBeNull();
    expect(container.querySelector('tfoot')).toBeNull();
    expect(screen.getAllByText('2024-01-15').length).toBeGreaterThan(0);
  });
});

describe('Folio register', () => {
  beforeEach(() => {
    style.value = 'folio';
  });

  it('groups entries under a date row instead of a Date column', () => {
    const { container } = renderList();
    const groups = container.querySelectorAll('th[scope="colgroup"]');
    expect(groups).toHaveLength(2);
    expect(groups[0].textContent).toMatch(/Tuesday, January 16/);
    expect(screen.queryByText('2024-01-15')).toBeNull();
  });

  it.each([
    ['one account', true],
    ['every account', false],
  ])('draws a header cell for every row cell, so no column shifts (%s)', (_label, single) => {
    // Folio draws no Description cell; a header that still drew one pushed
    // every later column one to the left.
    const { container } = renderList({ isSingleAccountView: single });
    const headerCells = container.querySelectorAll('thead tr:last-child > th').length;
    const rowsDrawn = container.querySelectorAll('tbody tr.ui-register-row');
    expect(rowsDrawn.length).toBeGreaterThan(0);
    rowsDrawn.forEach((row) => expect(row.children).toHaveLength(headerCells));
    expect(container.querySelector('thead')?.textContent).not.toMatch(/Description/i);
  });

  it('splits the signed amount into Payment and Deposit', () => {
    const { container } = renderList();
    const body = container.querySelectorAll('tbody tr.ui-register-row');
    expect(body[0].querySelector('.ui-register-deposit')?.textContent).toBe('$200.00');
    expect(body[0].querySelector('.ui-register-payment')?.textContent).toBe('');
    expect(body[1].querySelector('.ui-register-payment')?.textContent).toBe('$50.00');
    expect(body[1].querySelector('.ui-register-deposit')?.textContent).toBe('');
  });

  it('prints balances from the running-balance walk, with no rule under them', () => {
    const { container } = renderList();
    const cells = Array.from(container.querySelectorAll('tbody tr.ui-register-row td.ui-register-balance')) as HTMLElement[];
    expect(cells[0].textContent).toBe('$1000.00');
    expect(cells[0].style.backgroundSize).toBe('');
    expect(container.querySelector('.ui-register-legend')?.textContent).not.toMatch(/rule under each balance/i);
  });

  it.each([
    ['one account', true, false],
    ['every account', false, false],
    ['selecting', true, true],
  ])('draws a date row cell under every column, so the money rules run unbroken (%s)', (_label, single, selecting) => {
    // A single full-width date cell cut the Payment, Deposit and Balance
    // rules at every day (#2948).
    const { container } = renderList({ isSingleAccountView: single, ...(selecting ? { selectionMode: true, selectedIds: new Set<string>() } : {}) });
    const headerCells = Array.from(container.querySelectorAll('thead tr:last-child > th'));
    const dayRows = Array.from(container.querySelectorAll('tbody tr.ui-register-group-row'));
    expect(dayRows).toHaveLength(2);
    const ruled = (cells: Element[]) =>
      cells.map((cell, i) => (cell.classList.contains('ui-register-money') ? i : -1)).filter((i) => i >= 0);
    // Payment, Deposit and Balance, in the header, every date row and every entry.
    expect(ruled(headerCells)).toHaveLength(3);
    dayRows.forEach((row) => {
      expect(row.children).toHaveLength(headerCells.length);
      expect(ruled(Array.from(row.children))).toEqual(ruled(headerCells));
      expect(row.querySelectorAll('[colspan]')).toHaveLength(0);
    });
    container.querySelectorAll('tbody tr.ui-register-row').forEach((row) => {
      expect(ruled(Array.from(row.children))).toEqual(ruled(headerCells));
    });
    // The label sits under the Payee header.
    const payeeAt = headerCells.findIndex((th) => th.classList.contains('ui-register-payee'));
    expect(dayRows[0].children[payeeAt].textContent).toMatch(/Tuesday, January 16/);
    const foot = container.querySelector('tfoot tr') as HTMLElement;
    expect(ruled(Array.from(foot.children))).toEqual(ruled(headerCells));
  });

  it('totals the page in a footer', () => {
    const { container } = renderList();
    const foot = container.querySelector('tfoot') as HTMLElement;
    expect(within(foot).getByText('$75.00')).toBeTruthy();
    expect(within(foot).getByText('$200.00')).toBeTruthy();
  });

  it('converts an all-accounts page into the default currency before totalling it', () => {
    const { container } = renderList({
      isSingleAccountView: false,
      startingBalance: undefined,
      transactions: [
        // The server's factor for the row's own date: 100 USD was 150 CAD.
        makeTx({ id: 'u', amount: -100, currencyCode: 'USD', reportingCurrencyCode: 'CAD', reportingRate: 1.5 }),
        makeTx({ id: 'k', amount: -30, reportingCurrencyCode: 'CAD', reportingRate: 1 }),
      ],
    });
    const foot = container.querySelector('tfoot') as HTMLElement;
    // 100 USD is 150 CAD; adding the two face values would say 130.
    expect(within(foot).getByText('$180.00')).toBeTruthy();
    expect(within(foot).queryByTestId('partial-total-marker')).toBeNull();
  });

  it('marks the footer partial when a currency on the page has no rate', () => {
    const { container } = renderList({
      isSingleAccountView: false,
      startingBalance: undefined,
      transactions: [
        makeTx({ id: 'j', amount: -5000, currencyCode: 'JPY', reportingCurrencyCode: 'CAD', reportingRate: null }),
        makeTx({ id: 'k', amount: -30, reportingCurrencyCode: 'CAD', reportingRate: 1 }),
      ],
    });
    const foot = container.querySelector('tfoot') as HTMLElement;
    expect(within(foot).getByText('$30.00')).toBeTruthy();
    expect(within(foot).getAllByTestId('partial-total-marker').length).toBeGreaterThan(0);
  });

  it.each([
    ['one account', { isSingleAccountView: true }],
    ['every account', { isSingleAccountView: false }],
    ['selecting', { selectionMode: true, selectedIds: new Set<string>() }],
  ])('lays the footer out cell for cell under the rows, tier classes and all (%s)', (_label, extra) => {
    // The container tiers hide columns with a class, so a footer that spanned
    // colCount columns put the totals under Status and Actions at mid widths
    // and past the table's edge on a phone (#2305).
    const { container } = renderList(extra);
    const tiers = (cell: Element) =>
      Array.from(cell.classList).filter((c) => c === 'hidden' || c.startsWith('@min-')).join(' ');
    const row = Array.from(container.querySelector('tbody tr.ui-register-row')!.children);
    const foot = Array.from(container.querySelector('tfoot tr')!.children);
    expect(foot.map(tiers)).toEqual(row.map(tiers));
    foot.forEach((cell) => expect((cell as HTMLTableCellElement).colSpan).toBe(1));
    const paymentAt = row.findIndex((cell) => cell.classList.contains('ui-register-payment'));
    expect(foot[paymentAt].textContent).toBe('$75.00');
    expect(foot[paymentAt + 1].textContent).toBe('$200.00');
  });

  it('takes the wide inset, which halves the padding on a phone, where Standard keeps the default', () => {
    // Folio's second money column is what a phone's register has no room for
    // at the default inset; the payee was squeezed to nothing (#2305).
    useDensityStore.setState({ densities: { transactions: 'dense' } });
    try {
      const { container, unmount } = renderList();
      const cell = container.querySelector('tbody tr.ui-register-row > td') as HTMLElement;
      expect(cell.className).toMatch(/(^|\s)px-1\.5 sm:px-3(\s|$)/);
      unmount();
      style.value = 'standard';
      const standard = renderList();
      const standardCell = standard.container.querySelector('tbody tr.ui-register-row > td') as HTMLElement;
      expect(standardCell.className).not.toMatch(/px-1\.5/);
      expect(standardCell.className).toMatch(/(^|\s)px-3(\s|$)/);
      standard.unmount();
    } finally {
      useDensityStore.setState({ densities: {} });
    }
  });

  describe('on a phone, where the rows draw no balance column', () => {
    beforeEach(() => {
      phone.value = true;
      return () => {
        phone.value = false;
      };
    });

    // Rows a (+200, Jan 16), b (-50) and c (-25, Jan 15) under a balance of
    // 1000 after the newest: Jan 16 closed at 1000 and Jan 15 at 800, the
    // balance beside its newest row b, never c's 850 (issue #2486).
    const figures = (container: HTMLElement) =>
      Array.from(container.querySelectorAll('[data-testid="day-closing-balance-figure"]')).map(
        (el) => el.textContent,
      );

    it('prints the balance each day closed on beside its date, in place of the day net', () => {
      const { container } = renderList();
      const groups = Array.from(container.querySelectorAll('th[scope="colgroup"]'));
      expect(groups).toHaveLength(2);
      expect(figures(container)).toEqual(['$1000.00', '$800.00']);
      expect(groups[1].textContent).not.toMatch(/75\.00/);
      // Named for a screen reader: the same place holds the day net elsewhere.
      expect(within(groups[0] as HTMLElement).getByText('Balance at end of day').className).toBe('sr-only');
    });

    it('reads the closing balance from the newest row when the page runs oldest first', () => {
      const asc = { field: 'date', direction: 'asc' } as const;
      // Oldest first, the seed is still the balance after the newest row.
      const { container } = renderList({ sort: asc, rowsSort: asc, transactions: [...rows].reverse() });
      // c (Jan 15) is drawn first; b, Jan 15's newest row, closed it at 800.
      expect(figures(container)).toEqual(['$800.00', '$1000.00']);
    });

    it('withholds the close of a day whose newer rows are on the previous page', () => {
      // Page 2, newest first: Jan 16 may have later rows on page 1, so 1000
      // is only the balance after the newest Jan 16 row on this page.
      const { container } = renderList({ currentPage: 2, totalPages: 3 });
      expect(figures(container)).toEqual(['Continues on the previous page', '$800.00']);
    });

    it('withholds the close of a day whose newer rows are on the next page, oldest first', () => {
      const asc = { field: 'date', direction: 'asc' } as const;
      const { container, unmount } = renderList({
        sort: asc,
        rowsSort: asc,
        transactions: [...rows].reverse(),
        currentPage: 1,
        totalPages: 2,
      });
      expect(figures(container)).toEqual(['$800.00', 'Continues on the next page']);
      unmount();
      // The last page has nothing newer: every day closes.
      const last = renderList({
        sort: asc,
        rowsSort: asc,
        transactions: [...rows].reverse(),
        currentPage: 2,
        totalPages: 2,
      });
      expect(figures(last.container)).toEqual(['$800.00', '$1000.00']);
    });

    it('signs and colours a negative close as the balance column does', () => {
      const { container } = renderList({ startingBalance: -10 });
      const figure = container.querySelector('[data-testid="day-closing-balance-figure"] > span') as HTMLElement;
      expect(figure.textContent).toBe('-$10.00');
      expect(figure.className).toMatch(/text-red-600/);
    });

    it('keeps the day net on one account while there is no balance to walk from', () => {
      const { container } = renderList({ startingBalance: undefined });
      expect(container.querySelector('[data-testid="day-closing-balance"]')).toBeNull();
      const groups = container.querySelectorAll('th[scope="colgroup"]');
      expect(groups[1].querySelector('.ui-register-group-net')?.textContent).toBe('$-75.00');
    });

    it('prints the close on the Investments page cash register, which passes no sort (issue #2508)', () => {
      const { container } = renderInvestmentsCashRegister();
      expect(figures(container)).toEqual(['$1000.00', '$800.00']);
    });

    it('keeps the day net across accounts, where there is no running balance', () => {
      const { container } = renderList({ isSingleAccountView: false, startingBalance: undefined });
      expect(container.querySelector('[data-testid="day-closing-balance"]')).toBeNull();
      const groups = container.querySelectorAll('th[scope="colgroup"]');
      expect(groups[0].querySelector('.ui-register-group-net')?.textContent).toBe('$200.00');
      expect(groups[1].querySelector('.ui-register-group-net')?.textContent).toBe('$-75.00');
    });
  });

  it('keeps the Date column when the register is not in date order', () => {
    const payeeSort = { field: 'payee', direction: 'asc' } as const;
    const { container } = renderList({ sort: payeeSort, rowsSort: payeeSort });
    expect(container.querySelector('th[scope="colgroup"]')).toBeNull();
    expect(container.querySelector('tfoot')).toBeNull();
  });
});

describe('Money register', () => {
  beforeEach(() => {
    style.value = 'money';
  });

  it('splits the signed amount into Payment and Deposit', () => {
    const { container } = renderList();
    const body = container.querySelectorAll('tbody tr.ui-register-row');
    expect(body[0].querySelector('.ui-register-deposit')?.textContent).toBe('$200.00');
    expect(body[0].querySelector('.ui-register-payment')?.textContent).toBe('');
    expect(body[1].querySelector('.ui-register-payment')?.textContent).toBe('$50.00');
  });

  it('keeps the Date column, as Microsoft Money did, with no date group rows, totals or legend', () => {
    const { container } = renderList();
    expect(container.querySelector('th[scope="colgroup"]')).toBeNull();
    expect(container.querySelector('tfoot')).toBeNull();
    expect(container.querySelector('.ui-register-legend')).toBeNull();
    expect(screen.getAllByText('2024-01-15').length).toBeGreaterThan(0);
    expect(within(container.querySelector('thead')!).getByText('Date')).toBeInTheDocument();
  });

  it.each([
    ['one account', true],
    ['every account', false],
  ])('draws a header cell for every row cell, so no column shifts (%s)', (_label, single) => {
    const { container } = renderList({ isSingleAccountView: single });
    const headerCells = container.querySelectorAll('thead tr:last-child > th').length;
    const rowsDrawn = container.querySelectorAll('tbody tr.ui-register-row');
    expect(rowsDrawn.length).toBeGreaterThan(0);
    rowsDrawn.forEach((row) => expect(row.children).toHaveLength(headerCells));
  });
});

describe('Money register, Microsoft Money layout', () => {
  beforeEach(() => {
    style.value = 'money';
    useHiddenColumnsStore.getState().setHidden('transactions', []);
  });
  afterEach(() => {
    // Unmount first: a store written under a mounted register re-renders it.
    cleanup();
    useDensityStore.setState({ densities: {} });
    useHiddenColumnsStore.getState().setHidden('transactions', []);
  });

  const headers = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('thead tr:last-child > th')).map((th) => th.textContent?.replace(/[\u2195\u2191\u2193]/g, '').trim());
  const payeeCell = (container: HTMLElement, row: number) =>
    container.querySelectorAll('tbody tr.ui-register-row')[row].querySelector('td.ui-register-payee') as HTMLElement;

  it('orders the columns Num, Date, Payee, C, Payment, Deposit, Balance, Actions', () => {
    useDensityStore.setState({ densities: { transactions: 'compact' } });
    const { container } = renderList();
    expect(headers(container)).toEqual(['Num', 'Date', 'Payee', 'C', 'Payment', 'Deposit', 'Balance', 'Actions']);
  });

  it('keeps every row to the payee alone in Top Line Only', () => {
    useDensityStore.setState({ densities: { transactions: 'compact' } });
    const { container } = renderList();
    const cell = payeeCell(container, 1);
    expect(cell.textContent).toBe('Grocery Store');
    expect(cell.querySelector('.ui-money-register-detail')).toBeNull();
  });

  it('writes the category under the payee and the memo under that in All Details', () => {
    useDensityStore.setState({ densities: { transactions: 'normal' } });
    const { container } = renderList();
    expect(headers(container)).toContain('Payee / Category / Memo');
    const lines = Array.from(payeeCell(container, 1).children).map((line) => line.textContent);
    expect(lines).toEqual(['Grocery Store', 'Groceries', 'Weekly shop']);
  });

  it.each([
    ['Top Line Only', 'compact'],
    ['All Details', 'normal'],
  ] as const)('leads a register of more than one account with an Account column (%s)', (_label, density) => {
    useDensityStore.setState({ densities: { transactions: density } });
    const { container } = renderList({ isSingleAccountView: false, startingBalance: undefined });
    expect(headers(container)[0]).toBe('Account');
    const row = container.querySelectorAll('tbody tr.ui-register-row')[1];
    expect(row.children[0].textContent).toBe('Chequing');
    // The column says it, so the detail line no longer repeats it.
    if (density === 'normal') expect(payeeCell(container, 1).children[1].textContent).toBe('Groceries');
  });

  it('draws no Account column on one account, where every row would repeat the page title', () => {
    const { container } = renderList({ isSingleAccountView: true });
    expect(headers(container)).not.toContain('Account');
  });

  // Microsoft Money's register had fixed columns: the Money style offers no
  // Columns menu, the only way back for a hidden column, so it does not apply
  // the columns the reader hid in another style either.
  it('draws its fixed columns whatever the reader hid in another style', () => {
    useDensityStore.setState({ densities: { transactions: 'normal' } });
    useHiddenColumnsStore.getState().setHidden('transactions', ['refNumber', 'status', 'description']);
    const { container } = renderList();
    expect(headers(container)).toEqual(['Num', 'Date', 'Payee / Category / Memo', 'C', 'Payment', 'Deposit', 'Balance', 'Actions']);
    const lines = Array.from(payeeCell(container, 1).children).map((line) => line.textContent);
    expect(lines).toEqual(['Grocery Store', 'Groceries', 'Weekly shop']);
    // The reader's choice is kept for the other styles.
    expect([...(useHiddenColumnsStore.getState().columns.transactions ?? [])].sort()).toEqual(['description', 'refNumber', 'status']);
  });

  it('offers no Columns menu, and no Hide column on a long-pressed header', () => {
    renderList({ showToolbar: true, currentPage: 1, totalPages: 1, totalItems: rows.length, pageSize: 25, onPageChange: vi.fn() });
    expect(screen.queryByRole('button', { name: /columns/i })).toBeNull();
    const numHeader = screen.getAllByRole('columnheader').find((th) => th.textContent?.startsWith('Num'))!;
    fireEvent.contextMenu(numHeader);
    expect(screen.queryByRole('button', { name: /hide column/i })).toBeNull();
  });

  // A phone draws the standard register, so it keeps the standard table's
  // Columns menu and the reader's hidden columns.
  it('keeps the Columns menu and the hidden columns on a phone', () => {
    phone.value = true;
    try {
      useHiddenColumnsStore.getState().setHidden('transactions', ['refNumber']);
      renderList({ showToolbar: true, currentPage: 1, totalPages: 1, totalItems: rows.length, pageSize: 25, onPageChange: vi.fn() });
      expect(screen.getByRole('button', { name: /columns/i })).toBeInTheDocument();
    } finally {
      phone.value = false;
    }
  });

  it("draws the docked form's row as the current row", () => {
    const { container } = renderList({ activeTransactionId: rows[1].id });
    const current = container.querySelectorAll('tbody tr[aria-current="true"]');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAttribute('data-active', 'true');
    expect(payeeCell(container, 1).closest('tr')).toBe(current[0]);
  });

  it('offers Top Line Only and All Details in place of the density button', () => {
    useDensityStore.setState({ densities: { transactions: 'dense' } });
    renderList({ showToolbar: true, currentPage: 1, totalPages: 1, totalItems: rows.length, pageSize: 25, onPageChange: vi.fn() });
    const view = screen.getByRole('group', { name: 'Register view' });
    const topLine = within(view).getByRole('button', { name: 'Top Line Only' });
    const allDetails = within(view).getByRole('button', { name: 'All Details' });
    // Dense, chosen in another style, is a one-line view too.
    expect(topLine).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(allDetails);
    expect(useDensityStore.getState().densities.transactions).toBe('normal');
    fireEvent.click(topLine);
    expect(useDensityStore.getState().densities.transactions).toBe('compact');
    expect(screen.queryByTitle('Toggle row density')).toBeNull();
  });

  it('offers the Transaction Form toggle only where the host asks for it', () => {
    const toolbar = { showToolbar: true, currentPage: 1, totalPages: 1, totalItems: rows.length, pageSize: 25, onPageChange: vi.fn() };
    useTransactionEntryStore.setState({ mode: 'inline' });
    try {
      const { unmount } = renderList(toolbar);
      expect(screen.queryByRole('button', { name: 'Transaction Form' })).toBeNull();
      unmount();

      renderList({ ...toolbar, moneyEntryToggle: true });
      const toggle = screen.getByRole('button', { name: 'Transaction Form' });
      expect(toggle).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(toggle);
      expect(useTransactionEntryStore.getState().mode).toBe('form');
      expect(toggle).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(toggle);
      expect(useTransactionEntryStore.getState().mode).toBe('inline');
    } finally {
      useTransactionEntryStore.setState({ mode: 'inline' });
    }
  });

  it("switches the Transaction Form toggle through the host's guard, which may hold it", () => {
    const toolbar = { showToolbar: true, currentPage: 1, totalPages: 1, totalItems: rows.length, pageSize: 25, onPageChange: vi.fn() };
    useTransactionEntryStore.setState({ mode: 'inline' });
    let held: (() => void) | null = null;
    try {
      renderList({ ...toolbar, moneyEntryToggle: true, guardEntryModeChange: (change: () => void) => { held = change; } });
      fireEvent.click(screen.getByRole('button', { name: 'Transaction Form' }));
      expect(useTransactionEntryStore.getState().mode).toBe('inline');
      act(() => held!());
      expect(useTransactionEntryStore.getState().mode).toBe('form');
    } finally {
      act(() => useTransactionEntryStore.setState({ mode: 'inline' }));
    }
  });

  describe('the inline entry line', () => {
    const inlineEntry = (rowId: string | null) => ({
      rowId,
      render: (columns: unknown) => (
        <div data-testid="inline-line" data-label={rowId ?? 'new'} data-columns={JSON.stringify(columns)} />
      ),
    });
    const bodyOrder = () =>
      Array.from(document.querySelectorAll('tbody > tr')).map((tr) =>
        tr.querySelector('[data-testid="inline-line"]') ? 'line' : (tr.textContent ?? '').includes('Employer') ? 'a' : 'row',
      );

    it('draws the line in place of the row being edited, across every column', () => {
      renderList({ inlineEntry: inlineEntry('a') });
      const line = screen.getByTestId('inline-line');
      expect(screen.queryByText('Employer')).toBeNull();
      const cell = line.closest('td')!;
      const headCells = Array.from(document.querySelectorAll('thead tr:last-child > th')).reduce((n, th) => n + (th as HTMLTableCellElement).colSpan, 0);
      expect(cell.colSpan).toBe(headCells);
      expect(JSON.parse(line.dataset.columns!)).toEqual(
        expect.objectContaining({ showAccount: false, showNum: true, showRunningBalance: true }),
      );
    });

    it('puts a new line where a row dated today sorts', () => {
      const { unmount } = renderList({ inlineEntry: inlineEntry(null) });
      expect(bodyOrder()[0]).toBe('line');
      expect(screen.getByText('Employer')).toBeInTheDocument();
      unmount();

      const ascending = { field: 'date', direction: 'asc' } as const;
      renderList({ inlineEntry: inlineEntry(null), sort: ascending, rowsSort: ascending });
      expect(bodyOrder().at(-1)).toBe('line');
    });

    it("draws an edit whose row has left the page where a new line goes, never out of sight", () => {
      renderList({ inlineEntry: inlineEntry('row-on-another-page') });
      expect(screen.getByTestId('inline-line')).toHaveAttribute('data-label', 'row-on-another-page');
      expect(bodyOrder()[0]).toBe('line');
    });

    it('is drawn by the Money register only', () => {
      style.value = 'folio';
      renderList({ inlineEntry: inlineEntry(null) });
      expect(screen.queryByTestId('inline-line')).toBeNull();
    });
  });

  it.each([
    ['Normal', 'normal', true],
    ['Compact', 'compact', false],
    ['Dense', 'dense', false],
  ] as const)(
    'keeps the standard register and its density button on a phone (%s)',
    (_label, density, card) => {
      phone.value = true;
      try {
        useDensityStore.setState({ densities: { transactions: density } });
        const { container } = renderList({ showToolbar: true, currentPage: 1, totalPages: 1, totalItems: rows.length, pageSize: 25, onPageChange: vi.fn() });
        expect(container.querySelector('.ui-money-register-row')).toBeNull();
        expect(container.querySelectorAll('.ui-register-card-lead').length > 0).toBe(card);
        expect(container.querySelectorAll('tbody tr.ui-register-row').length).toBeGreaterThan(0);
        expect(screen.queryByRole('group', { name: 'Register view' })).toBeNull();
        expect(screen.getByTitle('Toggle row density')).toBeInTheDocument();
      } finally {
        phone.value = false;
      }
    },
  );
});

describe('Folio register, category', () => {
  it('prints the category as ledger text, and keeps the capsule in Standard', () => {
    style.value = 'folio';
    const folio = renderList();
    expect(folio.container.querySelector('.ui-register-cat')).not.toBeNull();
    expect(folio.container.querySelector('.ui-register-cat.rounded-full')).toBeNull();
    expect(screen.getAllByText('Groceries').length).toBeGreaterThan(0);
    folio.unmount();

    style.value = 'standard';
    const standard = renderList();
    expect(standard.container.querySelector('.ui-register-cat')).toBeNull();
  });
});

describe('Folio register, Description hidden', () => {
  beforeEach(() => {
    style.value = 'folio';
    useHiddenColumnsStore.getState().setHidden('transactions', []);
  });

  it('prints the memo after the payee until the reader hides Description, then drops it', () => {
    const { container, unmount } = renderList();
    expect(container.querySelector('.ui-register-memo')).not.toBeNull();
    unmount();

    useHiddenColumnsStore.getState().setHidden('transactions', ['description']);
    const hidden = renderList();
    expect(hidden.container.querySelectorAll('tbody tr.ui-register-row').length).toBeGreaterThan(0);
    expect(hidden.container.querySelector('.ui-register-memo')).toBeNull();
    expect(screen.queryByText('Weekly shop')).toBeNull();
  });
});

describe('Going to a transfer\'s other side', () => {
  const linkedTo = (id: string, name: string) => ({ id: 'other', account: { id, name } }) as any;
  const transfer = makeTx({
    id: 'leg',
    isTransfer: true,
    linkedTransactionId: 'other',
    linkedTransaction: linkedTo('acc-2', 'Savings'),
    categoryId: null,
    category: null,
    payeeName: 'Move money',
  });
  const rowOf = () => {
    const name = screen.getAllByText('Move money')[0];
    return (name.closest('tr') ?? name.closest('li'))!;
  };

  beforeEach(() => {
    phone.value = false;
    act(() => useDensityStore.setState({ densities: { transactions: 'normal' } } as any));
  });
  afterEach(() => {
    phone.value = false;
    style.value = 'standard';
  });

  const cases = (['standard', 'folio', 'pebble', 'money'] as const).flatMap((ui) =>
    [false, true].map((onPhone) => ({ ui, onPhone })),
  );

  it.each(cases)('$ui (phone: $onPhone): from the label and from the menu', ({ ui, onPhone }) => {
    style.value = ui;
    phone.value = onPhone;
    const onTransferClick = vi.fn();
    const onEdit = vi.fn();
    renderList({ transactions: [transfer], onTransferClick, onEdit });

    fireEvent.click(within(rowOf() as HTMLElement).getAllByRole('button', { name: /Savings/ })[0]);
    expect(onTransferClick).toHaveBeenLastCalledWith('acc-2', 'other');
    expect(onEdit).not.toHaveBeenCalled();

    onTransferClick.mockClear();
    fireEvent.contextMenu(rowOf());
    fireEvent.click(screen.getByRole('button', { name: /Go to linked transaction/ }));
    expect(onTransferClick).toHaveBeenLastCalledWith('acc-2', 'other');
  });

  it.each(cases)('$ui (phone: $onPhone): no way to an account the reader cannot open', ({ ui, onPhone }) => {
    style.value = ui;
    phone.value = onPhone;
    renderList({
      transactions: [{ ...transfer, linkedTransaction: linkedTo('acc-9', 'Hidden account') }],
      onTransferClick: vi.fn(),
      openableAccountIds: new Set(['acc-1', 'acc-2']),
    });
    expect(screen.queryByRole('button', { name: /Hidden account/ })).not.toBeInTheDocument();
    fireEvent.contextMenu(rowOf());
    expect(screen.queryByText('Go to linked transaction')).not.toBeInTheDocument();
  });

  it('Pebble: the side panel links too, and follows to the row it opens', () => {
    style.value = 'pebble';
    const onTransferClick = vi.fn();
    const other = makeTx({ id: 'other', payeeName: 'Arrived', transactionDate: '2024-01-10' });
    renderList({ transactions: [transfer, other], onTransferClick });
    const panel = () => screen.getByRole('complementary');
    expect(within(panel()).getByText('Move money')).toBeInTheDocument();
    fireEvent.click(within(panel()).getByRole('button', { name: 'Transfer To: Savings' }));
    expect(onTransferClick).toHaveBeenCalledWith('acc-2', 'other');
    expect(within(panel()).getByText('Arrived')).toBeInTheDocument();
  });

  it('Pebble: a flashing row takes its inspected ink only once the flash is over', () => {
    style.value = 'pebble';
    const props = { transactions: [transfer], isSingleAccountView: true };
    const { rerender } = render(<TransactionList {...props} highlightTransactionId="leg" />);
    const row = screen.getByTestId('pebble-row');
    expect(row).toHaveAttribute('aria-current', 'true');
    expect(row).not.toHaveClass('bg-gray-900');
    rerender(<TransactionList {...props} highlightTransactionId={null} />);
    expect(screen.getByTestId('pebble-row')).toHaveClass('bg-gray-900');
  });
});

describe('Pebble register', () => {
  beforeEach(() => {
    style.value = 'pebble';
    useHiddenColumnsStore.getState().setHidden('transactions', []);
  });

  it('names the other account of a transfer, with its direction, in words beside an arrow for phones, in the row and the inspector (issues #3374, #3384)', () => {
    const transfer = { isTransfer: true, payeeName: 'INTERCO', categoryId: null, category: null };
    const linkedTo = (name: string) => makeTx({ id: 'other', account: { id: 'acc-2', name } as any });
    renderList({
      transactions: [
        makeTx({ id: 'out', ...transfer, amount: -100, linkedTransaction: linkedTo('Savings') }),
        makeTx({ id: 'in', ...transfer, amount: 100, linkedTransaction: linkedTo('Joint') }),
        makeTx({ id: 'unknown', ...transfer, amount: -5 }),
      ],
    });
    const [out, into, unknown] = screen.getAllByTestId('pebble-row');
    expect(within(out).getAllByText('INTERCO')).not.toHaveLength(0);
    // Under the payee on a phone the arrow, in the category column from `sm` the words.
    expect(within(out).getByText('→ Savings').parentElement).toHaveClass('sm:hidden');
    expect(within(out).getByText('Transfer To: Savings').parentElement).toHaveClass('hidden', 'sm:flex');
    expect(within(out).queryByText('Transfer')).not.toBeInTheDocument();
    expect(within(into).getByText('Joint →').parentElement).toHaveClass('sm:hidden');
    expect(within(into).getByText('Transfer From: Joint').parentElement).toHaveClass('hidden', 'sm:flex');
    // The counterpart is not in the payload, so nothing is guessed.
    expect(within(unknown).getAllByText('Transfer')).toHaveLength(2);

    const inspector = screen.getByRole('complementary');
    expect(within(inspector).getByText('Transfer To: Savings')).toBeInTheDocument();
    fireEvent.click(into);
    expect(within(screen.getByRole('complementary')).getByText('Transfer From: Joint')).toBeInTheDocument();
  });

  it('drops the description after the payee when the reader hides Description', () => {
    const { container, unmount } = renderList();
    const rowsText = () =>
      Array.from(container.querySelectorAll('[data-testid="pebble-row"]')).map((r) => r.textContent);
    expect(rowsText().some((t) => t?.includes(' · '))).toBe(true);
    unmount();

    useHiddenColumnsStore.getState().setHidden('transactions', ['description']);
    const hidden = renderList();
    const rows = Array.from(hidden.container.querySelectorAll('[data-testid="pebble-row"]'));
    expect(rows).toHaveLength(3);
    expect(rows.some((r) => r.textContent?.includes(' · '))).toBe(false);
  });

  it('marks a row with attachments or warranties with the paperclip and shield, unless Attachments is hidden (issue #2596)', async () => {
    mockAttachmentList.mockResolvedValue([]);
    mockWarrantyList.mockResolvedValue({ data: [] });
    const withFiles = [
      makeTx({ id: 'a', attachmentCount: 2, warrantyCount: 1 }),
      makeTx({ id: 'b', attachmentCount: 0, warrantyCount: 0 }),
    ];
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = renderList({ transactions: withFiles });
    });
    const [first, second] = screen.getAllByTestId('pebble-row');
    // The phone line and the wider category column each carry the badges.
    expect(within(first).getAllByRole('button', { name: '2 attachments' })).toHaveLength(2);
    expect(within(first).getAllByRole('img', { name: '1 warranty' })).toHaveLength(2);
    expect(within(second).queryByTestId('pebble-row-files')).toBeNull();
    view.unmount();

    useHiddenColumnsStore.getState().setHidden('transactions', ['attachments']);
    await act(async () => {
      renderList({ transactions: withFiles });
    });
    expect(within(screen.getAllByTestId('pebble-row')[0]).queryByTestId('pebble-row-files')).toBeNull();
  });

  it('shows a row its tags to the right of the category, as filters, unless Tags is hidden (issue #2940)', async () => {
    const onTagClick = vi.fn();
    const tagged = [
      makeTx({
        id: 'a',
        tags: [
          { id: 'tag-1', name: 'Vacation', color: '#3b82f6' },
          { id: 'tag-2', name: 'Reimbursable', color: null },
        ] as any,
      }),
      makeTx({ id: 'b', tags: [] }),
    ];
    const view = renderList({ transactions: tagged, onTagClick });
    const [first, second] = screen.getAllByTestId('pebble-row');
    const strip = within(first).getByTestId('pebble-row-tags');
    // Beside the category, in the column that measures whether they fit.
    const column = strip.parentElement as HTMLElement;
    expect(column.className).toContain('@container/pebble-category');
    expect(within(column).getByText('Groceries')).toBeInTheDocument();
    expect(strip.previousElementSibling?.textContent).toBe('Groceries');
    // Only where the column has room for them.
    expect(strip.className).toContain('hidden');
    expect(strip.className).toContain('@3xs/pebble-category:flex');
    expect(within(second).queryByTestId('pebble-row-tags')).toBeNull();

    fireEvent.click(within(strip).getByRole('button', { name: 'Vacation' }));
    expect(onTagClick).toHaveBeenCalledWith('tag-1');
    view.unmount();

    useHiddenColumnsStore.getState().setHidden('transactions', ['tags']);
    renderList({ transactions: tagged, onTagClick });
    expect(within(screen.getAllByTestId('pebble-row')[0]).queryByTestId('pebble-row-tags')).toBeNull();
  });

  it('draws plain tag pills when the page offers no tag filter (issue #2940)', () => {
    renderList({
      transactions: [makeTx({ id: 'a', tags: [{ id: 'tag-1', name: 'Vacation', color: null }] as any })],
    });
    const strip = within(screen.getAllByTestId('pebble-row')[0]).getByTestId('pebble-row-tags');
    expect(within(strip).queryByRole('button')).toBeNull();
    expect(within(strip).getByText('Vacation')).toBeInTheDocument();
  });

  it('shows the inspected row its split lines, attachments and warranties (issue #2596)', async () => {
    mockAttachmentList.mockResolvedValue([
      { id: 'att-1', transactionId: 'a', warrantyId: null, filename: 'receipt.pdf', contentType: 'application/pdf' },
    ]);
    mockWarrantyList.mockResolvedValue({
      data: [{ id: 'w-1', name: 'Blender', status: 'active', isLifetime: false, expiresOn: '2027-01-01', daysLeft: 300 }],
    });
    const split = makeTx({
      id: 'a',
      isSplit: true,
      categoryId: null,
      category: null,
      attachmentCount: 1,
      warrantyCount: 1,
      splits: [
        { id: 's1', transactionId: 'a', categoryId: 'cat-1', category: { id: 'cat-1', name: 'Groceries' }, transferAccountId: null, transferAccount: null, linkedTransactionId: null, amount: -30, memo: null, createdAt: '' },
        { id: 's2', transactionId: 'a', categoryId: null, category: null, transferAccountId: null, transferAccount: null, linkedTransactionId: null, amount: -20, memo: null, createdAt: '' },
      ] as Transaction['splits'],
    });
    await act(async () => {
      renderList({ transactions: [split] });
    });
    const inspector = screen.getByRole('complementary');
    const splits = within(inspector).getByRole('region', { name: 'Splits' });
    expect(within(splits).getByText('Groceries')).toBeTruthy();
    expect(within(splits).getByText('Uncategorized')).toBeTruthy();
    expect(mockAttachmentList).toHaveBeenCalledWith({ transactionId: 'a' });
    expect(within(inspector).getByRole('button', { name: 'Preview receipt.pdf' })).toBeTruthy();
    expect(within(inspector).getByRole('link', { name: /Blender/ }).getAttribute('href')).toBe('/warranties/w-1');
  });

  it('flashes and scrolls to the deep-linked row (issue #2611)', () => {
    const scrolled: Element[] = [];
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
      scrolled.push(this);
    });
    renderList({ highlightTransactionId: 'b' });
    const target = screen.getAllByTestId('pebble-row')[1];
    expect(target.className).toContain('animate-highlight-flash');
    expect(scrolled).toEqual([target]);
    spy.mockRestore();
  });

  it('draws day blocks of rows instead of a table body', () => {
    const { container } = renderList();
    expect(container.querySelectorAll('[data-testid="pebble-row"]')).toHaveLength(3);
    expect(container.querySelector('tbody')).toBeNull();
  });

  it('heads each day with its closing balance below md, where the rows draw none, and its net from md (issue #2486)', () => {
    const { container } = renderList();
    const sections = Array.from(container.querySelectorAll('section'));
    expect(sections).toHaveLength(2);
    const balances = sections.map((section) => section.querySelector('[data-testid="day-closing-balance"]'));
    // Jan 15 closed at 800, the balance beside its newest row, never 850.
    expect(
      balances.map((el) => el?.querySelector('[data-testid="day-closing-balance-figure"]')?.textContent),
    ).toEqual(['$1000.00', '$800.00']);
    balances.forEach((el) => expect(el?.className).toMatch(/(^|\s)md:hidden(\s|$)/));
    const net = within(sections[1].querySelector('div') as HTMLElement).getByText('$-75.00');
    expect(net.closest('.md\\:inline')).toBeTruthy();
    // The rows' own balance column is the one hidden below md.
    expect(sections[1].querySelector('[data-testid="pebble-row"] .md\\:block')?.textContent).toBe('$800.00');
  });

  it('heads each day with its close on the Investments page cash register (issue #2508)', () => {
    const { container } = renderInvestmentsCashRegister();
    const figures = Array.from(
      container.querySelectorAll('section [data-testid="day-closing-balance-figure"]'),
    ).map((el) => el.textContent);
    expect(figures).toEqual(['$1000.00', '$800.00']);
  });

  it('withholds the close of a day continued on the previous page', () => {
    const { container } = renderList({ currentPage: 2, totalPages: 2 });
    const first = container.querySelector('section [data-testid="day-closing-balance-figure"]');
    expect(first?.textContent).toBe('Continues on the previous page');
  });

  it.each([
    ['across accounts', { isSingleAccountView: false, startingBalance: undefined }],
    ['on one account with no balance to walk from', { startingBalance: undefined }],
  ])('heads each day with its net alone where there is no running balance (%s)', (_label, extra) => {
    const { container } = renderList(extra);
    expect(container.querySelector('[data-testid="day-closing-balance"]')).toBeNull();
    const heading = container.querySelectorAll('section')[1].querySelector('div') as HTMLElement;
    expect(within(heading).getByText('$-75.00').className).not.toMatch(/hidden/);
  });

  it('labels the inspector region and shows the first row until another is clicked', () => {
    renderList();
    const inspector = screen.getByRole('complementary', { name: 'Selected transaction' });
    expect(within(inspector).getByText('Employer')).toBeTruthy();
    fireEvent.click(screen.getAllByTestId('pebble-row')[1]);
    expect(within(screen.getByRole('complementary')).getByText('Grocery Store')).toBeTruthy();
  });

  it("captions a split row's own tags as the transaction's and lists each line's tags under it (issue #3121)", () => {
    const split = makeTx({
      id: 'a',
      isSplit: true,
      categoryId: null,
      category: null,
      tags: [{ id: 'tg-a', name: 'Cost Centre A', color: null, icon: null }] as Transaction['tags'],
      splits: [
        { id: 's1', transactionId: 'a', categoryId: null, category: null, transferAccountId: null, transferAccount: null, linkedTransactionId: null, amount: -30, memo: null, createdAt: '', tags: [{ id: 'tg-b', name: 'Cost Centre B', color: null, icon: null }] },
        { id: 's2', transactionId: 'a', categoryId: null, category: null, transferAccountId: null, transferAccount: null, linkedTransactionId: null, amount: -20, memo: null, createdAt: '', tags: [{ id: 'tg-c', name: 'Cost Centre C', color: null, icon: null }] },
      ] as Transaction['splits'],
    });
    renderList({ transactions: [split] });
    const inspector = screen.getByRole('complementary');
    expect(within(inspector).getByText('Transaction tags')).toBeTruthy();
    expect(within(inspector).queryByText('Tags')).toBeNull();
    // The transaction's own tags draw as the same Pebble pills as the split lines' tags.
    const txTags = within(inspector).getByRole('list', { name: 'Transaction tags' });
    expect(within(txTags).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Cost Centre A']);
    const splits =within(inspector).getByRole('region', { name: 'Splits' });
    const lineTags = within(splits).getAllByRole('list', { name: 'Split tags' });
    expect(lineTags.map((l) => l.textContent)).toEqual(['Cost Centre B', 'Cost Centre C']);
  });

  it("captions a plain row's tags as Tags", () => {
    renderList({
      transactions: rows.map((r, i) =>
        i === 0 ? { ...r, tags: [{ id: 'tg-a', name: 'Cost Centre A', color: null, icon: null }] as Transaction['tags'] } : r,
      ),
    });
    const inspector = screen.getByRole('complementary');
    expect(within(inspector).getByText('Tags')).toBeTruthy();
    expect(within(inspector).queryByText('Transaction tags')).toBeNull();
  });

  it('shows the reference number in the inspector only when the row has one', () => {
    renderList({ transactions: rows.map((r) => (r.id === 'b' ? { ...r, referenceNumber: 'CHQ-1042' } : r)) });
    expect(within(screen.getByRole('complementary')).queryByText('CHQ-1042')).toBeNull();
    fireEvent.click(screen.getAllByTestId('pebble-row')[1]);
    expect(within(screen.getByRole('complementary')).getByText('CHQ-1042')).toBeTruthy();
  });

  it('redraws only the rows whose inspected state changed when another row is clicked', () => {
    renderList();
    rowFigureRenders.count = 0;
    // From the first row (inspected by default) to the third: those two
    // change, the second keeps its render.
    fireEvent.click(screen.getAllByTestId('pebble-row')[2]);
    expect(within(screen.getByRole('complementary')).getByText('Cafe')).toBeTruthy();
    expect(rowFigureRenders.count).toBe(2);
  });

  it('offers the actions a row already has', () => {
    const onEdit = vi.fn();
    renderList({ onEdit });
    const inspector = screen.getByRole('complementary');
    fireEvent.click(within(inspector).getByRole('button', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(within(inspector).getByRole('button', { name: 'Delete' })).toBeTruthy();
    expect(within(inspector).getByRole('button', { name: 'Copy' })).toBeTruthy();
  });

  it('offers Edit and Delete on an investment cash leg, and Delete removes the investment transaction', async () => {
    const { transactionsApi } = await import('@/lib/transactions');
    const { investmentsApi } = await import('@/lib/investments');
    (investmentsApi.deleteTransaction as any).mockResolvedValue(undefined);
    const onEdit = vi.fn();
    const onRefresh = vi.fn();
    const leg = makeTx({ id: 'leg', payeeName: 'Buy XEQT', linkedInvestmentTransactionId: 'inv-1' });
    renderList({ transactions: [leg], onEdit, onRefresh });
    const inspector = screen.getByRole('complementary');
    expect(within(inspector).queryByRole('button', { name: 'View' })).toBeNull();
    fireEvent.click(within(inspector).getByRole('button', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'leg' }));

    fireEvent.click(within(inspector).getByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Delete Investment Transaction')).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    });
    expect(investmentsApi.deleteTransaction).toHaveBeenCalledWith('inv-1');
    expect(transactionsApi.delete).not.toHaveBeenCalled();
    expect(onRefresh).toHaveBeenCalled();
  });

  it('drops the inspector to the first day block, past the sort strip and the day heading', () => {
    const spy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const top = this.tagName === 'UL' ? 172 : 100;
        return { top, left: 0, right: 0, bottom: top, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
      });
    try {
      const { container } = renderList();
      const register = container.querySelector('.ui-pebble-register') as HTMLElement;
      expect(register.style.getPropertyValue('--ui-pebble-first-block')).toBe('72px');
      expect(screen.getByRole('complementary').className).toContain('mt-[var(--ui-pebble-first-block,0px)]');
    } finally {
      spy.mockRestore();
    }
  });

  it('is reachable from the keyboard', () => {
    renderList();
    const row = screen.getAllByTestId('pebble-row')[2];
    expect(row.getAttribute('tabindex')).toBe('0');
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(within(screen.getByRole('complementary')).getByText('Cafe')).toBeTruthy();
  });

  it('shows the payee logo in the row avatar when the payee has one', () => {
    const withLogo = [
      makeTx({ id: 'l', payee: { id: 'p1', name: 'Grocery Store', hasLogo: true } as any }),
      makeTx({ id: 'n', payeeName: 'Cafe' }),
    ];
    renderList({ transactions: withLogo });
    const [logoRow, plainRow] = screen.getAllByTestId('pebble-row');
    expect(within(logoRow).getByRole('img', { name: 'Grocery Store' })).toBeTruthy();
    expect(within(plainRow).queryByRole('img')).toBeNull();
  });

  it('opens the payee instead of the row when the payee icon is clicked', () => {
    const onPayeeClick = vi.fn();
    renderList({
      onPayeeClick,
      transactions: [
        makeTx({ id: 'a', transactionDate: '2024-01-16', amount: 200, payeeId: 'payee-1', payeeName: 'Employer' }),
        makeTx({ id: 'b', transactionDate: '2024-01-15', amount: -50, payeeId: 'payee-2' }),
      ],
    });
    const secondRow = screen.getAllByTestId('pebble-row')[1];
    fireEvent.click(within(secondRow).getByRole('button', { name: 'View Grocery Store details' }));
    expect(onPayeeClick).toHaveBeenCalledWith('payee-2');
    // The click opened the payee, not the row it sits in: the inspector still
    // shows the first (default-inspected) row rather than switching to this one.
    expect(within(screen.getByRole('complementary')).getByText('Employer')).toBeTruthy();
  });

  it('leaves the avatar a plain, non-interactive disc when the row has no payee to open', () => {
    const onPayeeClick = vi.fn();
    renderList({ onPayeeClick, transactions: [makeTx({ id: 'a', payeeId: null, isTransfer: true })] });
    const row = screen.getAllByTestId('pebble-row')[0];
    expect(within(row).queryByRole('button', { name: /View .* details/ })).toBeNull();
  });

  it('draws the category icon in place of the dot when the category has one', () => {
    const iconTx = makeTx({
      id: 'i',
      category: { id: 'cat-1', name: 'Groceries', color: '#22c55e', icon: null } as any,
    });
    const { container } = renderList({
      isSingleAccountView: false,
      startingBalance: undefined,
      transactions: [iconTx],
      categoryIconMap: new Map([['cat-1', 'chart-bar']]),
    });
    const row = container.querySelector('[data-testid="pebble-row"]') as HTMLElement;
    expect(row.querySelector('span[style*="color"] > svg')).toBeTruthy();
  });

  it('cycles the status from the row without opening it, by click and keyboard', async () => {
    const { transactionsApi } = await import('@/lib/transactions');
    (transactionsApi.updateStatus as any).mockResolvedValue({ ...rows[1], status: TransactionStatus.CLEARED });
    renderList();
    const row = screen.getAllByTestId('pebble-row')[1];
    // Two controls, one per layout (the phone line and the wider row; CSS
    // shows one), both the same status button on the same handler.
    const buttons = within(row).getAllByRole('button', { name: 'Pending' });
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      (transactionsApi.updateStatus as any).mockClear();
      fireEvent.click(button);
      expect(transactionsApi.updateStatus).toHaveBeenCalledWith('b', TransactionStatus.CLEARED);
      // The row stayed uninspected: the inspector still shows the first row.
      expect(within(screen.getByRole('complementary')).getByText('Employer')).toBeTruthy();
      fireEvent.keyDown(button, { key: 'Enter' });
      expect(within(screen.getByRole('complementary')).getByText('Employer')).toBeTruthy();
    }
  });

  it('offers neither the Columns chooser nor the Density toggle', () => {
    renderList({ totalPages: 1, totalItems: 3, pageSize: 25, currentPage: 1, onPageChange: vi.fn() });
    expect(screen.queryByRole('button', { name: /columns/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /density/i })).toBeNull();
  });
});

describe('A provisional amount in every register style (issue #2397)', () => {
  const provisionalRows = [
    makeTx({ id: 'est', transactionDate: '2024-01-16', amount: 80, payeeName: 'From USD', isTransfer: true, amountIsProvisional: true }),
    makeTx({ id: 'firm', transactionDate: '2024-01-15', amount: -50, amountIsProvisional: false }),
  ];

  beforeEach(() => {
    useHiddenColumnsStore.getState().setHidden('transactions', []);
  });

  it('Standard: labels only the provisional row and offers Confirm amount on it alone', () => {
    style.value = 'standard';
    const onConfirmAmount = vi.fn();
    renderList({ transactions: provisionalRows, onConfirmAmount });
    expect(screen.getAllByTestId('provisional-amount-badge')).toHaveLength(1);
    const confirm = screen.getAllByRole('button', { name: 'Confirm amount' });
    expect(confirm).toHaveLength(1);
    fireEvent.click(confirm[0]);
    expect(onConfirmAmount).toHaveBeenCalledWith(expect.objectContaining({ id: 'est' }));
  });

  it('Standard: a joint account shared to the reader keeps the label but offers no action', () => {
    style.value = 'standard';
    const joint = new Map([['acc-1', { canCreate: true, canEdit: true, canDelete: true }]]);
    renderList({ transactions: provisionalRows, onConfirmAmount: vi.fn(), jointPermissionsByAccount: joint });
    expect(screen.getAllByTestId('provisional-amount-badge')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Confirm amount' })).toBeNull();
  });

  it('Standard: a row another user owns keeps the label but offers no action, before any account has loaded', () => {
    style.value = 'standard';
    useAuthStore.setState({ user: { id: 'u' } as any, actingAsUserId: null });
    try {
      const foreign = provisionalRows.map((tx) => ({ ...tx, userId: 'someone-else' }));
      const view = renderList({ transactions: foreign, onConfirmAmount: vi.fn() });
      expect(screen.getAllByTestId('provisional-amount-badge')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Confirm amount' })).toBeNull();
      view.unmount();
    } finally {
      useAuthStore.setState({ user: null, actingAsUserId: null });
    }
  });

  it('Standard: an acting delegate keeps the label but is not offered the action, which the server refuses them', () => {
    style.value = 'standard';
    useAuthStore.setState({ user: { id: 'delegate' } as any, actingAsUserId: 'u' });
    try {
      const view = renderList({ transactions: provisionalRows, onConfirmAmount: vi.fn() });
      expect(screen.getAllByTestId('provisional-amount-badge')).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Confirm amount' })).toBeNull();
      view.unmount();
    } finally {
      useAuthStore.setState({ user: null, actingAsUserId: null });
    }
  });

  it('Standard: the owner signed in as themselves is offered the action on their own row', () => {
    style.value = 'standard';
    useAuthStore.setState({ user: { id: 'u' } as any, actingAsUserId: null });
    try {
      const view = renderList({ transactions: provisionalRows, onConfirmAmount: vi.fn() });
      expect(screen.getAllByRole('button', { name: 'Confirm amount' })).toHaveLength(1);
      view.unmount();
    } finally {
      useAuthStore.setState({ user: null, actingAsUserId: null });
    }
  });

  it('Standard: with no signed-in identity known, ownership is left to the server', () => {
    style.value = 'standard';
    useAuthStore.setState({ user: null, actingAsUserId: null });
    renderList({ transactions: provisionalRows, onConfirmAmount: vi.fn() });
    expect(screen.getAllByRole('button', { name: 'Confirm amount' })).toHaveLength(1);
  });

  it('Folio: labels the provisional amount in its column', () => {
    style.value = 'folio';
    renderList({ transactions: provisionalRows, onConfirmAmount: vi.fn() });
    expect(screen.getAllByTestId('provisional-amount-badge')).toHaveLength(1);
  });

  it('Pebble: labels the row and the inspector, and the inspector confirms it', () => {
    style.value = 'pebble';
    const onConfirmAmount = vi.fn();
    renderList({ transactions: provisionalRows, onConfirmAmount });
    const [estRow, firmRow] = screen.getAllByTestId('pebble-row');
    expect(within(estRow).getByTestId('provisional-amount-badge')).toHaveTextContent('Estimated amount');
    expect(within(firmRow).queryByTestId('provisional-amount-badge')).toBeNull();
    const inspector = screen.getByRole('complementary');
    expect(within(inspector).getByTestId('provisional-amount-badge')).toBeTruthy();
    fireEvent.click(within(inspector).getByRole('button', { name: 'Confirm amount' }));
    expect(onConfirmAmount).toHaveBeenCalledWith(expect.objectContaining({ id: 'est' }));
  });

  it('Pebble: a confirmed row inspected shows neither label nor action', () => {
    style.value = 'pebble';
    renderList({ transactions: provisionalRows, onConfirmAmount: vi.fn() });
    fireEvent.click(screen.getAllByTestId('pebble-row')[1]);
    const inspector = screen.getByRole('complementary');
    expect(within(inspector).getByText('Grocery Store')).toBeTruthy();
    expect(within(inspector).queryByTestId('provisional-amount-badge')).toBeNull();
    expect(within(inspector).queryByRole('button', { name: 'Confirm amount' })).toBeNull();
  });
});
