import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@/test/render';
import { MonthlyCategoryBreakdownReport } from './MonthlyCategoryBreakdownReport';

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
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

// Both widths read the same resolved window here; what differs is how the
// report snaps its start and which presets it offers. A custom window keeps the
// resolved start; an N-year preset counts calendar years instead.
const mockResolvedRange = { start: '2024-11-15', end: '2025-06-30' };
let mockDateRange = 'custom';
let mockOffset = 0;
// Each width's setters, keyed by its storage key, so a test reads which
// width's window a switch wrote.
const mockSetters: Record<string, { range: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> }> = {};
function mockSettersFor(key: string) {
  mockSetters[key] ??= { range: vi.fn(), start: vi.fn(), end: vi.fn() };
  return mockSetters[key];
}
vi.mock('@/hooks/useReportPeriod', () => ({
  useReportPeriod: ({ storageKey }: { storageKey: string }) => ({
    dateRange: mockDateRange,
    setDateRange: mockSettersFor(storageKey).range,
    startDate: '',
    setStartDate: mockSettersFor(storageKey).start,
    endDate: '',
    setEndDate: mockSettersFor(storageKey).end,
    resolvedRange: mockResolvedRange,
    isValid: true,
    get offset() {
      return mockOffset;
    },
  }),
}));

vi.mock('@/components/ui/DateRangeSelector', () => ({
  DateRangeSelector: ({ ranges }: { ranges: readonly string[] }) => (
    <div data-testid="date-range-selector" data-ranges={ranges.join(',')} />
  ),
}));

const mockGetMonthlyCategoryBreakdown = vi.fn();
// The fixtures write monthly cells; `serveBreakdown` answers them as the
// server does, folded to the period asked for and with its totals.
vi.mock('@/lib/built-in-reports', async () => {
  const { serveBreakdown } = await import('@/test/monthly-breakdown-fixture');
  return {
    builtInReportsApi: {
      getMonthlyCategoryBreakdown: (...args: unknown[]) =>
        Promise.resolve(mockGetMonthlyCategoryBreakdown(...args)).then((fixture) =>
          serveBreakdown(fixture, args[0] as never),
        ),
    },
  };
});
vi.mock('@/lib/accounts', () => ({
  accountsApi: { getAll: () => Promise.resolve([]) },
}));
vi.mock('@/lib/tags', () => ({
  tagsApi: { getAll: () => Promise.resolve([]) },
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

const mockExportToCsv = vi.fn();
vi.mock('@/lib/csv-export', () => ({
  exportToCsv: (...args: unknown[]) => mockExportToCsv(...args),
}));

const mockExportToPdf = vi.fn();
vi.mock('@/lib/pdf-export', () => ({
  exportToPdf: (...args: unknown[]) => mockExportToPdf(...args),
}));

const PERIOD_KEY = 'monize-reports-monthly-category-breakdown-period';
const SORT_COLUMN_KEY = 'monize-reports-monthly-category-breakdown-sort-column';

const response = {
  currency: 'USD',
  months: ['2024-11', '2024-12', '2025-01', '2025-02'],
  data: [
    {
      categoryId: 'cat-groceries',
      categoryName: 'Groceries',
      parentId: 'cat-food',
      parentName: 'Food & Dining',
      parentIsIncome: false,
      isIncome: false,
      valuesByMonth: { '2024-11': 100, '2024-12': 200, '2025-01': 300, '2025-02': 400 },
      depositTotal: 0,
      withdrawalTotal: 1000,
    },
  ],
  transfers: [
    {
      accountId: 'acc-chequing',
      accountName: 'Chequing',
      direction: 'from',
      valuesByMonth: { '2024-12': 50, '2025-02': 25 },
    },
  ],
  missingCurrencies: [],
  excludedCount: 0,
};

async function renderReport() {
  await act(async () => {
    render(<MonthlyCategoryBreakdownReport />);
  });
  await screen.findByText('Groceries');
}

describe('MonthlyCategoryBreakdownReport yearly view', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 4, 15, 12));
    vi.clearAllMocks();
    window.localStorage.clear();
    mockDateRange = 'custom';
    mockOffset = 0;
    // A test that moves the window and fails before it restores it must not
    // leak that window into the next test.
    mockResolvedRange.start = '2024-11-15';
    mockResolvedRange.end = '2025-06-30';
    mockGetMonthlyCategoryBreakdown.mockResolvedValue(response);
  });

  it('starts an N-year preset on 1 January N years before the period end', async () => {
    // The window ends 2025-06-30 (a period the chevrons stepped back to), so
    // 5Y opens on 1 January 2020, not five years before today.
    mockDateRange = '5y';
    window.localStorage.setItem(PERIOD_KEY, '"year"');
    await renderReport();
    expect(mockGetMonthlyCategoryBreakdown).toHaveBeenLastCalledWith(
      expect.objectContaining({ startDate: '2020-01-01' }),
    );
  });

  it('opens a stepped-back yearly period on its own first year', async () => {
    // One step back, 5Y is the whole calendar years 2021-2025: five columns,
    // not the six that counting five years back from its end would draw.
    mockDateRange = '5y';
    mockOffset = -1;
    mockResolvedRange.start = '2021-01-01';
    mockResolvedRange.end = '2025-12-31';
    window.localStorage.setItem(PERIOD_KEY, '"year"');
    await renderReport();
    expect(mockGetMonthlyCategoryBreakdown).toHaveBeenLastCalledWith(
      expect.objectContaining({ startDate: '2021-01-01' }),
    );
    mockResolvedRange.start = '2024-11-15';
    mockResolvedRange.end = '2025-06-30';
  });

  it('opens monthly, with the monthly presets', async () => {
    await renderReport();
    expect(screen.getByRole('button', { name: 'Monthly' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('date-range-selector')).toHaveAttribute('data-ranges', '3m,6m,1y,ytd');
    expect(screen.getByText('11/2024')).toBeInTheDocument();
    expect(screen.getByText('Avg/month')).toBeInTheDocument();
    expect(mockGetMonthlyCategoryBreakdown).toHaveBeenLastCalledWith(
      expect.objectContaining({ startDate: '2024-11-01', endDate: '2025-06-30' }),
    );
  });

  it('switches to one column per year, summing the months, and remembers it', async () => {
    await renderReport();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    });

    expect(screen.getByRole('button', { name: 'Yearly' })).toHaveAttribute('aria-pressed', 'true');
    expect(window.localStorage.getItem(PERIOD_KEY)).toBe('"year"');
    expect(screen.getByTestId('date-range-selector')).toHaveAttribute('data-ranges', '2y,5y,10y,all');
    expect(screen.getByText('2024')).toBeInTheDocument();
    expect(screen.getByText('2025')).toBeInTheDocument();
    expect(screen.queryByText('11/2024')).not.toBeInTheDocument();
    // 2024 = 100 + 200, 2025 = 300 + 400; the average is over two years.
    expect(screen.getAllByText('- $300.00').length).toBeGreaterThan(0);
    expect(screen.getAllByText('- $700.00').length).toBeGreaterThan(0);
    expect(screen.getByText('Avg/year')).toBeInTheDocument();
    expect(screen.getAllByText('- $500.00').length).toBeGreaterThan(0);
    // The window starts on 1 January of its first year.
    await waitFor(() =>
      expect(mockGetMonthlyCategoryBreakdown).toHaveBeenLastCalledWith(
        expect.objectContaining({ startDate: '2024-01-01', endDate: '2025-06-30' }),
      ),
    );
  });

  it('drills a year cell into that year, ending where the window ends', async () => {
    window.localStorage.setItem(PERIOD_KEY, '"year"');
    await renderReport();

    await act(async () => {
      fireEvent.click(screen.getAllByText('- $300.00')[0]);
    });
    let url = mockPush.mock.calls[0][0] as string;
    expect(url).toContain('categoryIds=cat-groceries');
    expect(url).toContain('startDate=2024-01-01');
    expect(url).toContain('endDate=2024-12-31');

    await act(async () => {
      fireEvent.click(screen.getAllByText('- $700.00')[0]);
    });
    url = mockPush.mock.calls[1][0] as string;
    expect(url).toContain('startDate=2025-01-01');
    expect(url).toContain('endDate=2025-06-30');
  });

  it('drills a yearly transfer cell into that year', async () => {
    window.localStorage.setItem(PERIOD_KEY, '"year"');
    await renderReport();
    await act(async () => {
      fireEvent.click(screen.getAllByText('+ $50.00')[0]);
    });
    const url = mockPush.mock.calls[0][0] as string;
    expect(url).toContain('categoryIds=transfer');
    expect(url).toContain('accountIds=acc-chequing');
    expect(url).toContain('startDate=2024-01-01');
    expect(url).toContain('endDate=2024-12-31');
  });

  it('hides the current year until Include current year is on', async () => {
    const year = 2026;
    // The window runs to today: the year in progress is left out by ending the
    // request on the last day of the year before.
    const savedEnd = mockResolvedRange.end;
    mockResolvedRange.end = `${year}-05-01`;
    mockGetMonthlyCategoryBreakdown.mockResolvedValue({
      ...response,
      months: [`${year - 1}-06`, `${year}-01`],
      data: [
        {
          ...response.data[0],
          valuesByMonth: { [`${year - 1}-06`]: 100, [`${year}-01`]: 900 },
        },
      ],
      transfers: [],
    });
    window.localStorage.setItem(PERIOD_KEY, '"year"');
    await renderReport();

    expect(screen.queryAllByText('- $900.00')).toHaveLength(0);
    expect(mockGetMonthlyCategoryBreakdown).toHaveBeenLastCalledWith(
      expect.objectContaining({ endDate: `${year - 1}-12-31`, period: 'year' }),
    );
    expect(screen.queryByLabelText('Include current month')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Include current year'));
    });
    await waitFor(() => {
      expect(screen.getAllByText('- $900.00').length).toBeGreaterThan(0);
    });
    mockResolvedRange.end = savedEnd;
  });

  // Issue #3060: a yearly 2025 switched to months read as the monthly
  // width's own last six months instead of January to December 2025.
  it('opens the monthly width on the yearly window on screen', async () => {
    mockResolvedRange.start = '2025-01-01';
    mockResolvedRange.end = '2025-12-31';
    window.localStorage.setItem(PERIOD_KEY, '"year"');
    await renderReport();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Monthly' }));
    });
    const monthly = mockSetters['monize-reports-monthly-category-breakdown-range'];
    expect(monthly.range).toHaveBeenLastCalledWith('custom');
    expect(monthly.start).toHaveBeenLastCalledWith('2025-01-01');
    expect(monthly.end).toHaveBeenLastCalledWith('2025-12-31');
    expect(mockSetters['monize-reports-monthly-category-breakdown-yearly-range'].range).not.toHaveBeenCalled();
    mockResolvedRange.start = '2024-11-15';
    mockResolvedRange.end = '2025-06-30';
  });

  it('opens the yearly width on the whole years the monthly window falls in', async () => {
    await renderReport();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    });
    const yearly = mockSetters['monize-reports-monthly-category-breakdown-yearly-range'];
    expect(yearly.range).toHaveBeenLastCalledWith('custom');
    expect(yearly.start).toHaveBeenLastCalledWith('2024-01-01');
    expect(yearly.end).toHaveBeenLastCalledWith('2025-12-31');
  });

  it('keeps the monthly window when the yearly one is "all"', async () => {
    mockDateRange = 'all';
    mockResolvedRange.start = '';
    window.localStorage.setItem(PERIOD_KEY, '"year"');
    await renderReport();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Monthly' }));
    });
    expect(mockSetters['monize-reports-monthly-category-breakdown-range'].range).not.toHaveBeenCalled();
    mockResolvedRange.start = '2024-11-15';
  });

  it('drops a sort on a month column when switching to years', async () => {
    window.localStorage.setItem(SORT_COLUMN_KEY, '"2025-01"');
    await renderReport();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    });
    expect(window.localStorage.getItem(SORT_COLUMN_KEY)).toBe('"category"');
  });

  // The page added each year's monthly readings into its cell; the server now
  // folds a year's months before it reads them (issue #2413).
  it('asks the server for years, and a sort click asks for nothing again', async () => {
    window.localStorage.setItem(PERIOD_KEY, '"year"');
    await renderReport();
    expect(mockGetMonthlyCategoryBreakdown).toHaveBeenLastCalledWith(
      expect.objectContaining({ period: 'year' }),
    );
    const calls = mockGetMonthlyCategoryBreakdown.mock.calls.length;
    await act(async () => {
      fireEvent.click(screen.getByText('Total'));
    });
    expect(mockGetMonthlyCategoryBreakdown.mock.calls.length).toBe(calls);
  });

  it('exports the yearly columns under a yearly file name', async () => {
    window.localStorage.setItem(PERIOD_KEY, '"year"');
    await renderReport();
    fireEvent.click(screen.getByTitle('Export report'));
    await act(async () => {
      fireEvent.click(screen.getByText('CSV'));
    });
    const [filename, headers, rows] = mockExportToCsv.mock.calls[0];
    expect(filename).toBe('yearly-category-breakdown');
    expect(headers).toEqual(['Parent category', 'Category', '2024', '2025', 'Total', 'Avg/year']);
    expect(rows[0]).toEqual(['Food & Dining', 'Groceries', -300, -700, -1000, -500]);
  });

  it('prints the yearly columns in a PDF under a yearly file name', async () => {
    window.localStorage.setItem(PERIOD_KEY, '"year"');
    await renderReport();
    fireEvent.click(screen.getByTitle('Export report'));
    await act(async () => {
      fireEvent.click(screen.getByText('PDF'));
    });
    const { filename, subtitle, tableData } = mockExportToPdf.mock.calls[0][0];
    expect(filename).toBe('yearly-category-breakdown');
    expect(subtitle).toBe('2024 - 2025');
    expect(tableData.headers).toEqual(['Category', '2024', '2025', 'Total', 'Avg/year']);
  });
});
