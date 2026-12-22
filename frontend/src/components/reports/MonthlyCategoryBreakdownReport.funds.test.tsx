import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@/test/render';
import { within } from '@testing-library/react';
import { MonthlyCategoryBreakdownReport } from './MonthlyCategoryBreakdownReport';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
      formatPercent: (n: number, d = 1) => `${n.toFixed(d)}%`,
      defaultCurrency: 'USD',
    }),
  };
});

vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({
    formatDate: (d: string) => d,
    formatMonth: (m: string) => {
      const [year, mon] = m.split('-');
      return `${mon}/${year}`;
    },
    dateFormat: 'MM/DD/YYYY',
    datePattern: 'MM/DD/YYYY',
  }),
}));

vi.mock('@/hooks/useReportPeriod', () => ({
  useReportPeriod: () => ({
    dateRange: '6m',
    setDateRange: vi.fn(),
    startDate: '',
    setStartDate: vi.fn(),
    endDate: '',
    setEndDate: vi.fn(),
    resolvedRange: { start: '2025-01-15', end: '2025-06-30' },
    isValid: true,
    offset: 0,
  }),
}));

vi.mock('@/components/ui/DateRangeSelector', () => ({
  DateRangeSelector: () => <div data-testid="date-range-selector" />,
}));

const mockGetMonthly = vi.fn();
const mockGetIncomeVsExpenses = vi.fn();
// The fixtures write monthly cells; `serveBreakdown` answers them as the
// server does, folded to the period asked for and with its totals.
vi.mock('@/lib/built-in-reports', async () => {
  const { serveBreakdown } = await import('@/test/monthly-breakdown-fixture');
  return {
    builtInReportsApi: {
      getMonthlyCategoryBreakdown: (...args: unknown[]) =>
        Promise.resolve(mockGetMonthly(...args)).then((fixture) =>
          serveBreakdown(fixture, args[0] as never),
        ),
      getIncomeVsExpenses: (...args: unknown[]) => mockGetIncomeVsExpenses(...args),
    },
  };
});

const mockGetAllAccounts = vi.fn();
vi.mock('@/lib/accounts', () => ({
  accountsApi: { getAll: (...args: unknown[]) => mockGetAllAccounts(...args) },
}));
const mockGetAllTags = vi.fn();
vi.mock('@/lib/tags', () => ({
  tagsApi: { getAll: (...args: unknown[]) => mockGetAllTags(...args) },
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

const mockExportToPdf = vi.fn();
vi.mock('@/lib/pdf-export', () => ({
  exportToPdf: (...args: unknown[]) => mockExportToPdf(...args),
}));

const ACCOUNT = '11111111-1111-4111-8111-111111111111';

const MONTHLY = {
  currency: 'USD',
  months: ['2025-01', '2025-02'],
  data: [
    {
      categoryId: 'cat-groceries',
      categoryName: 'Groceries',
      parentId: 'cat-food',
      parentName: 'Food',
      parentIsIncome: false,
      isIncome: false,
      valuesByMonth: { '2025-01': 100, '2025-02': 200 },
      depositTotal: 0,
      withdrawalTotal: 300,
    },
  ],
  transfers: [],
  missingCurrencies: [],
  excludedCount: 0,
};

// The table's own expenses equal to the funding answer's, so the Balance
// arithmetic below reads the same either way; `MONTHLY` differs on purpose.
const SPENT_MONTHLY = {
  ...MONTHLY,
  data: [
    {
      ...MONTHLY.data[0],
      valuesByMonth: { '2025-01': 100, '2025-02': 8486 },
      withdrawalTotal: 8586,
    },
  ],
};

const totals = { income: 6279, expenses: 8586, net: -2307, knownIncome: 6279, knownExpenses: 8586, knownNet: -2307 };
const period = (p: string, income: number, expenses: number) => ({
  period: p,
  periodStart: `${p}-01`,
  periodEnd: `${p}-28`,
  income,
  expenses,
  net: income - expenses,
});
const flow = (p: string, taggedInflows: number, taggedOutflows = 0) => ({
  ...period(p, 0, 0),
  taggedInflows,
  taggedOutflows,
});
const funding = (over: Record<string, unknown> = {}, bucketOver: Record<string, unknown> = {}) => ({
  data: [period('2025-01', 3000, 100), period('2025-02', 3279, 8486)],
  totals,
  currency: 'USD',
  missingCurrencies: [],
  excludedCount: 0,
  tagKey: 'scope',
  buckets: [
    {
      value: 'household',
      isUntagged: false,
      data: [flow('2025-01', 0), flow('2025-02', 4516)],
      totals,
      taggedInflows: 4516,
      taggedOutflows: 0,
      missingCurrencies: [],
      excludedCount: 0,
      ...bucketOver,
    },
  ],
  ...over,
});

async function renderReport() {
  await act(async () => {
    render(<MonthlyCategoryBreakdownReport />);
  });
  await waitFor(() => expect(screen.getByText('Groceries')).toBeInTheDocument());
}

async function chooseScopeHousehold() {
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Break down by tag key'), { target: { value: 'scope' } });
  });
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Tag value'), { target: { value: 'household' } });
  });
}
const turnSwitchOn = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('switch', { name: 'Include tagged transfers' }));
  });
};

describe('MonthlyCategoryBreakdownReport funding view', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mockGetMonthly.mockResolvedValue(MONTHLY);
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllTags.mockResolvedValue([{ id: 't1', name: 'scope:household' }]);
  });

  it("is today's request with no key: no account scope, no funding call, no summary", async () => {
    mockGetAllTags.mockResolvedValue([]);
    await renderReport();
    expect(mockGetMonthly).toHaveBeenCalledWith({ startDate: '2025-01-01', endDate: '2025-06-30', period: 'month' });
    expect(mockGetIncomeVsExpenses).not.toHaveBeenCalled();
    expect(screen.queryByTestId('monthly-tagged-balance')).not.toBeInTheDocument();
  });

  it('filters the table by a chosen value, with no funding call while the switch is off', async () => {
    await renderReport();
    await chooseScopeHousehold();
    await waitFor(() =>
      expect(mockGetMonthly).toHaveBeenLastCalledWith({
        startDate: '2025-01-01',
        endDate: '2025-06-30',
        period: 'month',
        tagKey: 'scope',
        tagValue: 'household',
      }),
    );
    expect(mockGetIncomeVsExpenses).not.toHaveBeenCalled();
    expect(screen.queryByTestId('monthly-tagged-balance')).not.toBeInTheDocument();
  });

  it('sends no tag filter for a key with "All values" chosen', async () => {
    await renderReport();
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Break down by tag key'), { target: { value: 'scope' } });
    });
    // A key with one value is not chosen for the reader: the empty choice is "All values".
    expect(screen.getByLabelText('Tag value')).toHaveValue('');
    expect(screen.getByRole('option', { name: 'All values' })).toBeInTheDocument();
    expect(mockGetMonthly).toHaveBeenLastCalledWith({ startDate: '2025-01-01', endDate: '2025-06-30', period: 'month' });
    expect(mockGetIncomeVsExpenses).not.toHaveBeenCalled();
  });

  it('drops the tag filter again when the value goes back to "All values"', async () => {
    await renderReport();
    await chooseScopeHousehold();
    await waitFor(() => expect(mockGetMonthly).toHaveBeenLastCalledWith(expect.objectContaining({ tagValue: 'household' })));
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Tag value'), { target: { value: '' } });
    });
    await waitFor(() =>
      expect(mockGetMonthly).toHaveBeenLastCalledWith({ startDate: '2025-01-01', endDate: '2025-06-30', period: 'month' }),
    );
  });

  it('keeps the tag filter on the table while the switch adds the funding view', async () => {
    mockGetIncomeVsExpenses.mockResolvedValue(funding());
    await renderReport();
    await chooseScopeHousehold();
    await turnSwitchOn();
    await waitFor(() => expect(mockGetIncomeVsExpenses).toHaveBeenCalled());
    expect(mockGetMonthly).toHaveBeenLastCalledWith({
      startDate: '2025-01-01',
      endDate: '2025-06-30',
      period: 'month',
      tagKey: 'scope',
      tagValue: 'household',
    });
  });

  it('shows the per-month Balance block: 3,279 + 4,516 - 8,486 = -691, -8.86%', async () => {
    mockGetMonthly.mockResolvedValue(SPENT_MONTHLY);
    mockGetIncomeVsExpenses.mockResolvedValue(funding());
    await renderReport();
    await chooseScopeHousehold();
    await turnSwitchOn();

    await waitFor(() => expect(screen.getByTestId('monthly-tagged-balance').querySelector('table')).toBeTruthy());
    // The same window the table uses, snapped to the first of the month.
    expect(mockGetIncomeVsExpenses).toHaveBeenCalledWith({
      startDate: '2025-01-01',
      endDate: '2025-06-30',
      bucket: 'month',
      tagKey: 'scope',
    });
    const block = within(screen.getByTestId('monthly-tagged-balance'));
    const row = (label: string) => block.getByText(label).closest('tr') as HTMLElement;
    expect(row('Income')).toHaveTextContent('$3000.00');
    expect(row('Income')).toHaveTextContent('$3279.00');
    expect(row('Tagged inflows')).toHaveTextContent('$4516.00');
    expect(row('Expenses')).toHaveTextContent('$8486.00');
    expect(row('Balance')).toHaveTextContent('$-691.00');
    expect(row('Balance %')).toHaveTextContent('-8.86%');
    // January had no tagged inflow: income minus expenses.
    expect(row('Balance')).toHaveTextContent('$2900.00');
    // No tagged outflow in any month: the row is not drawn.
    expect(block.queryByText('Tagged outflows')).toBeNull();
  });

  it('shows the Balance block per year in the yearly view: 6,279 + 4,516 - 8,586 = 2,209', async () => {
    window.localStorage.setItem('monize-reports-monthly-category-breakdown-period', '"year"');
    mockGetMonthly.mockResolvedValue(SPENT_MONTHLY);
    // Asked for years, the server answers one period per year, its months
    // folded before it is read (issue #2413).
    const year = (income: number, expenses: number) => ({
      ...period('2025', income, expenses),
      periodStart: '2025-01-01',
      periodEnd: '2025-12-31',
    });
    mockGetIncomeVsExpenses.mockResolvedValue(
      funding(
        { data: [year(6279, 8586)] },
        { data: [{ ...year(0, 0), taggedInflows: 4516, taggedOutflows: 0 }] },
      ),
    );
    await renderReport();
    await chooseScopeHousehold();
    await turnSwitchOn();

    await waitFor(() => expect(screen.getByTestId('monthly-tagged-balance').querySelector('table')).toBeTruthy());
    expect(screen.getByText('Balance by year, including tagged transfers: household')).toBeInTheDocument();
    const block = within(screen.getByTestId('monthly-tagged-balance'));
    expect(block.getByText('2025')).toBeInTheDocument();
    const row = (label: string) => block.getByText(label).closest('tr') as HTMLElement;
    expect(row('Income')).toHaveTextContent('$6279.00');
    expect(row('Tagged inflows')).toHaveTextContent('$4516.00');
    expect(row('Expenses')).toHaveTextContent('$8586.00');
    expect(row('Balance')).toHaveTextContent('$2209.00');
    // 2,209 / (6,279 + 4,516).
    expect(row('Balance %')).toHaveTextContent('20.46%');
    expect(mockGetIncomeVsExpenses).toHaveBeenLastCalledWith(
      expect.objectContaining({ bucket: 'year' }),
    );
  });

  it("reads the Expenses row from the filtered table, not the funding answer's every expense", async () => {
    // The table holds 100 and 200 tagged household; the funding answer's
    // expenses (100, 8,486) are every expense in the accounts.
    mockGetIncomeVsExpenses.mockResolvedValue(funding());
    await renderReport();
    await chooseScopeHousehold();
    await turnSwitchOn();
    await waitFor(() => expect(screen.getByTestId('monthly-tagged-balance').querySelector('table')).toBeTruthy());
    const block = within(screen.getByTestId('monthly-tagged-balance'));
    const cells = (label: string) =>
      within(block.getByText(label).closest('tr') as HTMLElement).getAllByRole('cell');
    expect(cells('Expenses')[2]).toHaveTextContent('$200.00');
    expect(block.getByText('Expenses').closest('tr')).not.toHaveTextContent('$8486.00');
    // 3,279 + 4,516 - 200, over 3,279 + 4,516.
    expect(cells('Balance')[2]).toHaveTextContent('$7595.00');
    expect(cells('Balance %')[2]).toHaveTextContent('97.43%');
  });

  it("waits for the new value's table before drawing the block again", async () => {
    mockGetAllTags.mockResolvedValue([
      { id: 't1', name: 'scope:household' },
      { id: 't2', name: 'scope:work' },
    ]);
    mockGetIncomeVsExpenses.mockResolvedValue(
      funding({ buckets: [funding().buckets[0], { ...funding().buckets[0], value: 'work' }] }),
    );
    await renderReport();
    await chooseScopeHousehold();
    await turnSwitchOn();
    await waitFor(() => expect(screen.getByTestId('monthly-tagged-balance').querySelector('table')).toBeTruthy());

    // The table for the new value never answers in this test.
    mockGetMonthly.mockReturnValue(new Promise(() => {}));
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Tag value'), { target: { value: 'work' } });
    });
    await waitFor(() =>
      expect(mockGetMonthly).toHaveBeenLastCalledWith(expect.objectContaining({ tagValue: 'work' })),
    );
    expect(screen.getByTestId('monthly-tagged-balance').querySelector('table')).toBeNull();
  });

  it("leaves the block out while the table's request has failed", async () => {
    mockGetIncomeVsExpenses.mockResolvedValue(funding());
    await renderReport();
    await chooseScopeHousehold();
    await turnSwitchOn();
    await waitFor(() => expect(screen.getByTestId('monthly-tagged-balance').querySelector('table')).toBeTruthy());

    mockGetMonthly.mockRejectedValue(new Error('boom'));
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Tag value'), { target: { value: '' } });
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Tag value'), { target: { value: 'household' } });
    });
    await waitFor(() => expect(screen.queryByTestId('monthly-tagged-balance')).not.toBeInTheDocument());
  });

  it('marks Balance partial when the filtered table misses a rate', async () => {
    mockGetMonthly.mockResolvedValue({ ...SPENT_MONTHLY, missingCurrencies: ['EUR'], excludedCount: 1 });
    mockGetIncomeVsExpenses.mockResolvedValue(funding());
    await renderReport();
    await chooseScopeHousehold();
    await turnSwitchOn();
    await waitFor(() => expect(screen.getByTestId('monthly-tagged-balance').querySelector('table')).toBeTruthy());
    const block = within(screen.getByTestId('monthly-tagged-balance'));
    expect(block.getByText('Balance').closest('tr')).toHaveTextContent('$-691.00*');
    expect(block.getByText('Balance %').closest('tr')).not.toHaveTextContent('-8.86');
  });

  it('draws the Tagged outflows row once a shown month has some', async () => {
    mockGetIncomeVsExpenses.mockResolvedValue(
      funding({}, { data: [flow('2025-01', 0, 300), flow('2025-02', 4516)] }),
    );
    await renderReport();
    await chooseScopeHousehold();
    await turnSwitchOn();
    await waitFor(() => expect(screen.getByText('Tagged outflows')).toBeInTheDocument());
  });

  it('never adds a transfer to the category table: its figures are the report response', async () => {
    mockGetIncomeVsExpenses.mockResolvedValue(funding());
    await renderReport();
    const before = screen.getByText('Groceries').closest('tr')!.textContent;
    await chooseScopeHousehold();
    await turnSwitchOn();
    await waitFor(() => expect(screen.getByTestId('monthly-tagged-balance').querySelector('table')).toBeTruthy());
    expect(screen.getByText('Groceries').closest('tr')!.textContent).toBe(before);
  });

  it('shows a month the funding answer does not cover as unknown, not zero', async () => {
    mockGetIncomeVsExpenses.mockResolvedValue(funding({ data: [period('2025-01', 3000, 100)] }));
    await renderReport();
    await chooseScopeHousehold();
    await turnSwitchOn();
    await waitFor(() => expect(screen.getByTestId('monthly-tagged-balance').querySelector('table')).toBeTruthy());
    const block = within(screen.getByTestId('monthly-tagged-balance'));
    const balanceRow = block.getByText('Balance').closest('tr') as HTMLElement;
    const cells = within(balanceRow).getAllByRole('cell');
    expect(cells[1]).toHaveTextContent('$2900.00');
    expect(cells[2]).toHaveTextContent('\u2014');
  });

  it('marks Balance partial, withholds the percentage and says why when a rate is missing', async () => {
    mockGetMonthly.mockResolvedValue(SPENT_MONTHLY);
    mockGetIncomeVsExpenses.mockResolvedValue(funding({ missingCurrencies: ['EUR'], excludedCount: 1 }));
    await renderReport();
    await chooseScopeHousehold();
    await turnSwitchOn();
    await waitFor(() => expect(screen.getByTestId('monthly-tagged-balance').querySelector('table')).toBeTruthy());
    const block = within(screen.getByTestId('monthly-tagged-balance'));
    expect(block.getByText('Balance').closest('tr')).toHaveTextContent('$-691.00*');
    expect(block.getByText('Balance %').closest('tr')).not.toHaveTextContent('%*');
    expect(block.getByText('Balance %').closest('tr')).not.toHaveTextContent('-8.86');
    expect(block.getByText(/no exchange rate for EUR/)).toBeInTheDocument();
  });

  it('says so when the funding request fails, leaving the table in place', async () => {
    mockGetIncomeVsExpenses.mockRejectedValue(new Error('boom'));
    await renderReport();
    await chooseScopeHousehold();
    await turnSwitchOn();
    await waitFor(() =>
      expect(screen.getByText('The tagged transfer figures could not be loaded.')).toBeInTheDocument(),
    );
    expect(screen.getByText('Groceries')).toBeInTheDocument();
  });

  it('sends the account filter to the report and to the funding fetch', async () => {
    mockGetAllAccounts.mockResolvedValue([
      { id: ACCOUNT, name: 'Checking', accountType: 'CHEQUING', isClosed: false },
    ]);
    window.localStorage.setItem(
      'monize-reports-monthly-category-breakdown-accounts',
      JSON.stringify([ACCOUNT]),
    );
    mockGetIncomeVsExpenses.mockResolvedValue(funding());
    await renderReport();
    expect(mockGetMonthly).toHaveBeenLastCalledWith({
      startDate: '2025-01-01',
      endDate: '2025-06-30',
      period: 'month',
      accountIds: [ACCOUNT],
    });
    await chooseScopeHousehold();
    await turnSwitchOn();
    await waitFor(() => expect(mockGetIncomeVsExpenses).toHaveBeenCalled());
    expect(mockGetIncomeVsExpenses).toHaveBeenLastCalledWith({
      startDate: '2025-01-01',
      endDate: '2025-06-30',
      bucket: 'month',
      tagKey: 'scope',
      accountIds: [ACCOUNT],
    });
  });

  const pdfSubtitle = async () => {
    fireEvent.click(screen.getByTitle('Export report'));
    await act(async () => {
      fireEvent.click(screen.getByText('PDF'));
    });
    return mockExportToPdf.mock.calls.at(-1)![0].subtitle;
  };

  it('names no filter in the PDF subtitle while none is set', async () => {
    mockGetAllAccounts.mockResolvedValue([
      { id: ACCOUNT, name: 'Checking', accountType: 'CHEQUING', isClosed: false },
    ]);
    await renderReport();
    expect(await pdfSubtitle()).toBe('01/2025 - 02/2025');
  });

  it('names the selected accounts and the tag filter in the PDF subtitle', async () => {
    mockGetAllAccounts.mockResolvedValue([
      { id: ACCOUNT, name: 'Checking', accountType: 'CHEQUING', isClosed: false },
      { id: 'other', name: 'Savings', accountType: 'SAVINGS', isClosed: false },
    ]);
    window.localStorage.setItem(
      'monize-reports-monthly-category-breakdown-accounts',
      JSON.stringify([ACCOUNT]),
    );
    await renderReport();
    expect(await pdfSubtitle()).toBe('01/2025 - 02/2025 | Checking');
    await chooseScopeHousehold();
    await waitFor(() => expect(screen.getByTitle('Export report')).toBeEnabled());
    expect(await pdfSubtitle()).toBe('01/2025 - 02/2025 | Checking | scope:household');
  });

  it('still says the PDF is filtered when the account list did not load', async () => {
    mockGetAllAccounts.mockRejectedValue(new Error('500'));
    window.localStorage.setItem(
      'monize-reports-monthly-category-breakdown-accounts',
      JSON.stringify([ACCOUNT]),
    );
    await renderReport();
    expect(await pdfSubtitle()).toBe('01/2025 - 02/2025 | 1 account');
  });
});
