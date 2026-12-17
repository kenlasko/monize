import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act, within } from '@/test/render';
import { RealizedGainsReport } from './RealizedGainsReport';

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number, _currency?: string) => `$${n.toFixed(2)}`,
      formatCurrencyCompact: (n: number) => `$${n.toFixed(0)}`,
      formatCurrencyAxis: (n: number) => `$${n}`,
      defaultCurrency: 'CAD',
    }),
  };
});
vi.mock('@/hooks/useExchangeRates', () => ({
  useExchangeRates: () => ({
    defaultCurrency: 'CAD',
  }),
}));

// The selection the mocked range hook reports; a test moves it and re-renders.
const mockRange = { end: '2026-01-01' };
vi.mock('@/hooks/useReportPeriod', () => {
  const resolvedRange = {
    start: '2025-01-01',
    get end() { return mockRange.end; },
  };
  return {
    useReportPeriod: () => ({
      dateRange: '1y',
      setDateRange: vi.fn(),
      startDate: '',
      setStartDate: vi.fn(),
      endDate: '',
      setEndDate: vi.fn(),
      resolvedRange,
      isValid: true,
    }),
  };
});

vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({
    formatDate: (value: string) => value,
  }),
}));

vi.mock('@/lib/utils', async (importOriginal) => ({
  formatChartDate: (await importOriginal<typeof import('@/lib/utils')>()).formatChartDate,
  parseLocalDate: (d: string) => new Date(d + 'T00:00:00'),
  cn: (...inputs: any[]) => inputs.flat(Infinity).filter(Boolean).join(' '),
}));

vi.mock('@/components/ui/DateRangeSelector', () => ({
  DateRangeSelector: () => <div data-testid="date-range-selector" />,
}));

vi.mock('@/components/ui/ExportDropdown', () => ({
  ExportDropdown: ({ onExportCsv, onExportPdf, disabled }: any) => (
    <div data-testid="export-dropdown">
      {/* Disabled as the real one is, so a test can wait for the data. */}
      <button data-testid="export-csv" onClick={onExportCsv} disabled={disabled === true}>CSV</button>
      <button data-testid="export-pdf" onClick={onExportPdf} data-disabled={String(disabled === true)}>PDF</button>
    </div>
  ),
}));

const mockExportToCsv = vi.fn();
vi.mock('@/lib/csv-export', () => ({
  exportToCsv: (...args: any[]) => mockExportToCsv(...args),
}));

const mockExportToPdf = vi.fn().mockResolvedValue(undefined);
vi.mock('@/lib/pdf-export', () => ({
  exportToPdf: (...args: any[]) => mockExportToPdf(...args),
}));

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div data-testid="responsive-container">{children}</div>,
  BarChart: ({ children }: any) => <div data-testid="bar-chart">{children}</div>,
  Bar: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

const mockGetRealizedGains = vi.fn();
const mockGetInvestmentAccounts = vi.fn();

vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    getRealizedGains: (...args: any[]) => mockGetRealizedGains(...args),
    getInvestmentAccounts: (...args: any[]) => mockGetInvestmentAccounts(...args),
  },
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}));

// The server's reporting-currency figures default to the native ones (a CAD
// reader of CAD accounts); a case that is about conversion states its own.
const gainEntry = (overrides: Partial<Record<string, unknown>> = {}) => {
  const entry = {
    ...gainEntryNative(),
    ...overrides,
  } as Record<string, unknown>;
  return {
    inReportingCurrency: {
      currency: 'CAD',
      proceeds: entry.proceeds,
      costBasis: entry.costBasis,
      realizedGain: entry.realizedGain,
    },
    ...entry,
  };
};

const gainEntryNative = () => ({
  transactionId: 'sell-1',
  transactionDate: '2025-06-15',
  accountId: 'acc-1',
  accountName: 'TFSA',
  accountCurrencyCode: 'CAD',
  securityId: 'sec-1',
  symbol: 'AAPL',
  securityName: 'Apple Inc.',
  securityCurrencyCode: 'CAD',
  quantity: 50,
  price: 110,
  commission: 0,
  proceeds: 5500,
  costBasis: 5000,
  realizedGain: 500,
});

describe('RealizedGainsReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRange.end = '2026-01-01';
  });

  it('shows loading state initially', () => {
    mockGetRealizedGains.mockReturnValue(new Promise(() => {}));
    mockGetInvestmentAccounts.mockReturnValue(new Promise(() => {}));
    render(<RealizedGainsReport />);
    expect(document.querySelector('.animate-pulse')).toBeTruthy();
  });

  it('renders empty state when no sell transactions', async () => {
    mockGetRealizedGains.mockResolvedValue([]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText(/No sell transactions found/)).toBeInTheDocument();
    });
  });

  it('renders summary cards with realized gain data', async () => {
    mockGetRealizedGains.mockResolvedValue([
      gainEntry(),
      gainEntry({
        transactionId: 'sell-2',
        transactionDate: '2025-08-20',
        symbol: 'MSFT',
        securityName: 'Microsoft Corp.',
        proceeds: 3300,
        costBasis: 3000,
        realizedGain: 300,
      }),
    ]);
    mockGetInvestmentAccounts.mockResolvedValue([
      { id: 'acc-1', name: 'TFSA', currencyCode: 'CAD', accountSubType: 'INVESTMENT_CASH' },
    ]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText('Total Proceeds')).toBeInTheDocument();
    });
    expect(screen.getByText('Cost Basis')).toBeInTheDocument();
    expect(screen.getByText('Realized Gain/Loss')).toBeInTheDocument();
    expect(screen.getByText('Securities Sold')).toBeInTheDocument();
    // INV-CHARGE-006: the gain side of a categorized trading charge.
    expect(screen.getByTestId('investment-gain-note')).toHaveTextContent(/after investment fees and taxes/);
  });

  describe('a sale of unknown cost', () => {
    const unknownEntry = () =>
      gainEntry({
        transactionId: 'sell-unknown',
        symbol: 'MSFT',
        securityName: 'Microsoft Corp.',
        proceeds: 3500,
        costBasis: null,
        realizedGain: null,
      });

    it('shows the total gain as unknown and names the known part separately', async () => {
      mockGetRealizedGains.mockResolvedValue([gainEntry(), unknownEntry()]);
      mockGetInvestmentAccounts.mockResolvedValue([]);
      render(<RealizedGainsReport />);
      await waitFor(() => {
        expect(screen.getByText('Realized Gain/Loss')).toBeInTheDocument();
      });
      // The gain card holds the unknown marker, not the 500 of the other sale.
      const card = screen.getByText('Realized Gain/Loss').parentElement as HTMLElement;
      expect(within(card).getByTestId('unknown-amount')).toBeInTheDocument();
      expect(within(card).queryByText('+$500.00')).not.toBeInTheDocument();
      expect(within(card).getByText('Known part: $500.00')).toBeInTheDocument();
      expect(screen.getByText(/1 sale has an unknown cost/)).toBeInTheDocument();
    });

    it('shows the unknown marker beside a symbol whose sale has no known cost', async () => {
      mockGetRealizedGains.mockResolvedValue([gainEntry(), unknownEntry()]);
      mockGetInvestmentAccounts.mockResolvedValue([]);
      render(<RealizedGainsReport />);
      await waitFor(() => {
        expect(screen.getByTitle('Table')).toBeInTheDocument();
      });
      await act(async () => {
        fireEvent.click(screen.getByTitle('Table'));
      });
      expect(screen.getAllByTestId('unknown-amount').length).toBeGreaterThanOrEqual(2);
      expect(screen.getAllByText('MSFT').length).toBeGreaterThan(0);
    });

    it('exports the unknown cost as a marker, not a number', async () => {
      mockGetRealizedGains.mockResolvedValue([unknownEntry()]);
      mockGetInvestmentAccounts.mockResolvedValue([]);
      render(<RealizedGainsReport />);
      await waitFor(() => {
        expect(screen.getByTestId('export-csv')).toBeEnabled();
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId('export-csv'));
      });
      const rows = mockExportToCsv.mock.calls[0][2] as (string | number)[][];
      expect(rows[0].slice(3, 6)).toEqual([3500, 'Unknown', 'Unknown']);
    });
  });

  // INV-REPORT-005: the server sends a sale's figures unrounded so the page
  // reads its totals once; the CSV writes the screen's figure, rounded once.
  describe('unrounded sales (issue #2925)', () => {
    const sales = () => [
      gainEntry({ proceeds: 1.00249, costBasis: 0.5, realizedGain: 0.50249 }),
      gainEntry({ transactionId: 'sell-2', proceeds: 1.00249, costBasis: 0.5, realizedGain: 0.50249 }),
    ];

    it('totals the sales once, where four-place rows would read a cent high', async () => {
      mockGetRealizedGains.mockResolvedValue(sales());
      mockGetInvestmentAccounts.mockResolvedValue([]);
      render(<RealizedGainsReport />);
      const card = (await screen.findByText('Total Proceeds')).parentElement as HTMLElement;
      // 2.00498 reads $2.00; two four-place readings of 1.0025 read $2.01.
      expect(within(card).getByText('$2.00')).toBeInTheDocument();
    });

    it("writes each sale's figure at the display currency's places", async () => {
      mockGetRealizedGains.mockResolvedValue(sales());
      mockGetInvestmentAccounts.mockResolvedValue([]);
      render(<RealizedGainsReport />);
      await waitFor(() => {
        expect(screen.getByTestId('export-csv')).toBeEnabled();
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId('export-csv'));
      });
      const rows = mockExportToCsv.mock.calls[0][2] as (string | number)[][];
      expect(rows[0].slice(3, 6)).toEqual([1, 0.5, 0.5]);
    });
  });

  describe('totals the page builds (issue #2414)', () => {
    // Two sales of one security whose proceeds add to 2.0149999999999997 in
    // doubles: the float sum read $2.01 where the exact sum, 2.015, reads $2.02.
    const driftingSales = () => [
      gainEntry({ proceeds: 1.0007, costBasis: 0.5, realizedGain: 0.5007 }),
      gainEntry({ transactionId: 'sell-2', proceeds: 1.0143, costBasis: 0.5, realizedGain: 0.5143 }),
    ];

    it('reads each total once from the exact sum of the sales', async () => {
      mockGetRealizedGains.mockResolvedValue(driftingSales());
      mockGetInvestmentAccounts.mockResolvedValue([]);
      render(<RealizedGainsReport />);
      const card = (await screen.findByText('Total Proceeds')).parentElement as HTMLElement;
      expect(within(card).getByText('$2.02')).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByTitle('Table'));
      });
      // The security's row and the footer both read the single rounding.
      expect(screen.getAllByText('$2.02').length).toBeGreaterThanOrEqual(3);
      expect(screen.queryByText('$2.01')).not.toBeInTheDocument();
    });

    it('folds the securities by their exact sums, not their readings', async () => {
      // Each security gains 0.005, which reads $0.01; the two together are 0.01.
      mockGetRealizedGains.mockResolvedValue([
        gainEntry({ proceeds: 1.005, costBasis: 1, realizedGain: 0.005 }),
        gainEntry({
          transactionId: 'sell-2',
          symbol: 'MSFT',
          securityName: 'Microsoft Corp.',
          proceeds: 1.005,
          costBasis: 1,
          realizedGain: 0.005,
        }),
      ]);
      mockGetInvestmentAccounts.mockResolvedValue([]);
      render(<RealizedGainsReport />);
      await screen.findByText('Total Proceeds');
      await act(async () => {
        fireEvent.click(screen.getByTestId('export-pdf'));
      });
      await waitFor(() => expect(mockExportToPdf).toHaveBeenCalledTimes(1));
      const { tableData } = mockExportToPdf.mock.calls[0][0];
      expect(tableData.totalRow.slice(3, 6)).toEqual(['$2.01', '$2.00', '$0.01']);
    });

    it("marks a security's own row partial when one of its sales had no rate", async () => {
      mockGetRealizedGains.mockResolvedValue([
        gainEntry(),
        gainEntry({
          transactionId: 'sell-2',
          inReportingCurrency: {
            currency: 'CAD',
            proceeds: null,
            costBasis: null,
            realizedGain: null,
            missingRatePairs: ['EUR->CAD'],
          },
        }),
        gainEntry({
          transactionId: 'sell-3',
          symbol: 'MSFT',
          securityName: 'Microsoft Corp.',
        }),
      ]);
      mockGetInvestmentAccounts.mockResolvedValue([]);
      render(<RealizedGainsReport />);
      await screen.findByText('Total Proceeds');
      await act(async () => {
        fireEvent.click(screen.getByTitle('Table'));
      });
      const row = (symbol: string) =>
        screen.getAllByText(symbol).map((el) => el.closest('tr')).find((tr) => tr?.closest('tbody'))!;
      // AAPL left a sale out: each of its three figures is marked.
      expect(within(row('AAPL')).getAllByTestId('partial-total-marker')).toHaveLength(3);
      // MSFT is whole.
      expect(within(row('MSFT')).queryByTestId('partial-total-marker')).not.toBeInTheDocument();
    });

    it('marks the totals partial when a sale had no rate', async () => {
      mockGetRealizedGains.mockResolvedValue([
        gainEntry(),
        gainEntry({
          transactionId: 'sell-2',
          inReportingCurrency: {
            currency: 'CAD',
            proceeds: null,
            costBasis: null,
            realizedGain: null,
            missingRatePairs: ['EUR->CAD'],
          },
        }),
      ]);
      mockGetInvestmentAccounts.mockResolvedValue([]);
      render(<RealizedGainsReport />);
      const card = (await screen.findByText('Total Proceeds')).parentElement as HTMLElement;
      expect(within(card).getByTestId('partial-total-marker')).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByTestId('export-pdf'));
      });
      await waitFor(() => expect(mockExportToPdf).toHaveBeenCalledTimes(1));
      const { tableData } = mockExportToPdf.mock.calls[0][0];
      expect(tableData.totalRow[3]).toBe('$5500.00 (partial total)');
    });
  });

  it('renders view type toggle buttons', async () => {
    mockGetRealizedGains.mockResolvedValue([]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByTitle('Bar Chart')).toBeInTheDocument();
    });
    expect(screen.getByTitle('Table')).toBeInTheDocument();
  });

  it('renders chart with gain data', async () => {
    mockGetRealizedGains.mockResolvedValue([gainEntry()]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText('Realized Gains by Security')).toBeInTheDocument();
    });
    expect(screen.getByTestId('bar-chart')).toBeInTheDocument();
  });

  it('renders sell transactions table', async () => {
    mockGetRealizedGains.mockResolvedValue([gainEntry()]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText(/Sell Transactions/)).toBeInTheDocument();
    });
    expect(screen.getByText('AAPL')).toBeInTheDocument();
  });

  it('labels a return of capital row and shows no shares or price for it (#1800)', async () => {
    mockGetRealizedGains.mockResolvedValue([
      gainEntry({
        transactionId: 'roc-1',
        action: 'RETURN_OF_CAPITAL',
        quantity: 0,
        price: 0,
        proceeds: 700,
        costBasis: 500,
        realizedGain: 200,
      }),
    ]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText('Return of capital beyond cost basis')).toBeInTheDocument();
    });
    const row = screen.getByText('Return of capital beyond cost basis').closest('tr')!;
    const cells = within(row).getAllByRole('cell');
    // Shares and price: nothing was sold, so nothing to show.
    expect(cells[2]).toHaveTextContent(/^Shares-$/);
    expect(cells[3]).toHaveTextContent(/^Price-$/);
  });

  it('does not label an ordinary sale as a return of capital', async () => {
    mockGetRealizedGains.mockResolvedValue([gainEntry({ action: 'SELL' })]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText(/Sell Transactions/)).toBeInTheDocument();
    });
    expect(screen.queryByText('Return of capital beyond cost basis')).not.toBeInTheDocument();
  });

  it('queries the realized-gains endpoint with the selected date range', async () => {
    mockGetRealizedGains.mockResolvedValue([]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(mockGetRealizedGains).toHaveBeenCalledWith(
        expect.objectContaining({
          startDate: '2025-01-01',
          endDate: '2026-01-01',
        }),
      );
    });
  });

  it('switches to table view when Table button is clicked', async () => {
    mockGetRealizedGains.mockResolvedValue([gainEntry()]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByTitle('Table')).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.click(screen.getByTitle('Table'));
    });
    expect(screen.getByText('Realized Gains Detail')).toBeInTheDocument();
  });

  it('switches back to chart view when Chart button is clicked', async () => {
    mockGetRealizedGains.mockResolvedValue([gainEntry()]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByTitle('Table')).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.click(screen.getByTitle('Table'));
    });
    expect(screen.getByText('Realized Gains Detail')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTitle('Bar Chart'));
    });
    expect(screen.getByText('Realized Gains by Security')).toBeInTheDocument();
  });

  it('shows table view with security rows and totals', async () => {
    mockGetRealizedGains.mockResolvedValue([
      gainEntry(),
      gainEntry({
        transactionId: 'sell-loss',
        symbol: 'TSLA',
        securityName: 'Tesla Inc.',
        proceeds: 2000,
        costBasis: 3000,
        realizedGain: -1000,
      }),
    ]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByTitle('Table')).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.click(screen.getByTitle('Table'));
    });
    expect(screen.getAllByText('TSLA').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Tesla Inc.').length).toBeGreaterThan(0);
    expect(screen.getByText('Total')).toBeInTheDocument();
  });

  it('shows no gains or losses message when all chartData gains are zero', async () => {
    mockGetRealizedGains.mockResolvedValue([
      gainEntry({ proceeds: 5000, costBasis: 5000, realizedGain: 0 }),
    ]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText('No gains or losses to display.')).toBeInTheDocument();
    });
  });

  it('shows gainers and losers count in Securities Sold card', async () => {
    mockGetRealizedGains.mockResolvedValue([
      gainEntry({ transactionId: 'g1', symbol: 'AAPL', realizedGain: 500 }),
      gainEntry({ transactionId: 'l1', symbol: 'TSLA', realizedGain: -200 }),
    ]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText('1 gain')).toBeInTheDocument();
    });
    expect(screen.getByText('1 loss')).toBeInTheDocument();
  });

  it('shows only gainers count when no losers', async () => {
    mockGetRealizedGains.mockResolvedValue([
      gainEntry({ transactionId: 'g1', symbol: 'AAPL', realizedGain: 500 }),
    ]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText('1 gain')).toBeInTheDocument();
    });
  });

  it('shows only losers count when no gainers', async () => {
    mockGetRealizedGains.mockResolvedValue([
      gainEntry({ transactionId: 'l1', symbol: 'TSLA', realizedGain: -300 }),
    ]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText('1 loss')).toBeInTheDocument();
    });
  });

  it('shows negative total gain in red', async () => {
    mockGetRealizedGains.mockResolvedValue([
      gainEntry({ symbol: 'TSLA', realizedGain: -1000 }),
    ]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      // negative gain card has red class
      const gainCard = screen.getByText('Realized Gain/Loss').nextElementSibling as HTMLElement;
      expect(gainCard.className).toMatch(/red/);
    });
  });

  it('exports CSV with realized gains data', async () => {
    mockGetRealizedGains.mockResolvedValue([gainEntry()]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByTestId('export-csv')).toBeEnabled();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('export-csv'));
    });
    expect(mockExportToCsv).toHaveBeenCalledWith(
      'realized-gains',
      expect.arrayContaining(['Security', 'Date Sold']),
      expect.any(Array),
    );
  });

  it('exports CSV with dash for return % when cost basis is zero', async () => {
    mockGetRealizedGains.mockResolvedValue([
      gainEntry({ costBasis: 0, proceeds: 1000, realizedGain: 1000 }),
    ]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByTestId('export-csv')).toBeEnabled();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('export-csv'));
    });
    expect(mockExportToCsv).toHaveBeenCalled();
    const rows = mockExportToCsv.mock.calls[0][2] as any[][];
    // Last column (Return %) should be '-' when costBasis is 0
    expect(rows[0][rows[0].length - 1]).toBe('-');
  });

  it('exports CSV with N/A for symbol when symbol is null', async () => {
    mockGetRealizedGains.mockResolvedValue([
      gainEntry({ symbol: null }),
    ]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByTestId('export-csv')).toBeEnabled();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('export-csv'));
    });
    expect(mockExportToCsv).toHaveBeenCalled();
    const rows = mockExportToCsv.mock.calls[0][2] as any[][];
    expect(rows[0][0]).toBe('N/A');
  });

  it('exports PDF with realized gains data', async () => {
    mockGetRealizedGains.mockResolvedValue([gainEntry()]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByTestId('export-pdf')).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('export-pdf'));
    });
    await waitFor(() => {
      expect(mockExportToPdf).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Realized Gains Report',
          filename: 'realized-gains',
        }),
      );
    });
  });

  it('formats the PDF table and total row as the screen does, keeping the CSV numbers raw', async () => {
    // 2.50498 read once at two places, as the server sends it.
    mockGetRealizedGains.mockResolvedValue([
      gainEntry({ proceeds: 2.5, costBasis: 1, realizedGain: 1.5 }),
    ]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByTestId('export-pdf')).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('export-pdf'));
    });
    await waitFor(() => expect(mockExportToPdf).toHaveBeenCalledTimes(1));
    const { tableData } = mockExportToPdf.mock.calls[0][0];
    expect(tableData.rows[0].slice(3, 6)).toEqual(['$2.50', '$1.00', '$1.50']);
    expect(tableData.totalRow.slice(3, 6)).toEqual(['$2.50', '$1.00', '$1.50']);
    await act(async () => {
      fireEvent.click(screen.getByTestId('export-csv'));
    });
    expect((mockExportToCsv.mock.calls[0][2] as unknown[][])[0].slice(3, 6)).toEqual([2.5, 1, 1.5]);
  });

  it('uses Unknown symbol and name for entries with no symbol/securityName', async () => {
    mockGetRealizedGains.mockResolvedValue([
      gainEntry({ symbol: null, securityName: null }),
    ]);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText(/Sell Transactions/)).toBeInTheDocument();
    });
    // Table view should show N/A for null symbol
    await act(async () => {
      fireEvent.click(screen.getByTitle('Table'));
    });
    expect(screen.getByText('Unknown')).toBeInTheDocument();
    expect(screen.getByText('Unknown Security')).toBeInTheDocument();
  });

  it('filters out INVESTMENT_BROKERAGE accounts from the account filter', async () => {
    mockGetRealizedGains.mockResolvedValue([]);
    mockGetInvestmentAccounts.mockResolvedValue([
      { id: 'acc-cash', name: 'TFSA Cash', currencyCode: 'CAD', accountSubType: 'INVESTMENT_CASH' },
      { id: 'acc-broker', name: 'TFSA Brokerage', currencyCode: 'CAD', accountSubType: 'INVESTMENT_BROKERAGE' },
    ]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText('No sell transactions found for this period.')).toBeInTheDocument();
    });
    // Open the account filter: cash account appears; brokerage should not
    fireEvent.click(screen.getByRole('button', { name: 'Filter by account' }));
    expect(screen.getByText('TFSA Cash')).toBeInTheDocument();
    expect(screen.queryByText('TFSA Brokerage')).not.toBeInTheDocument();
  });

  it('shows a retryable error when realized gains fail to load', async () => {
    mockGetRealizedGains.mockRejectedValue(new Error('Network error'));
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText(/Failed to load report data/)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Try Again/ })).toBeInTheDocument();
  });

  it('handles API error for accounts gracefully', async () => {
    mockGetRealizedGains.mockResolvedValue([]);
    mockGetInvestmentAccounts.mockRejectedValue(new Error('Network error'));
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText('No sell transactions found for this period.')).toBeInTheDocument();
    });
  });

  it('formats values with currency code when a foreign-currency account is selected', async () => {
    mockGetInvestmentAccounts.mockResolvedValue([
      { id: 'acc-usd', name: 'US Brokerage', currencyCode: 'USD', accountSubType: 'INVESTMENT_CASH' },
    ]);
    mockGetRealizedGains.mockResolvedValue([gainEntry({ accountCurrencyCode: 'USD' })]);
    render(<RealizedGainsReport />);
    const trigger = await screen.findByRole('button', { name: 'Filter by account' });
    // Select the USD account to trigger isForeign = true path
    await act(async () => { fireEvent.click(trigger); });
    await act(async () => {
      fireEvent.click(screen.getByText('US Brokerage'));
    });
    await waitFor(() => {
      // When isForeign, fmtValue appends the currency code
      // Look for any element containing "USD" as a suffix (formatCurrencyFull appends " USD")
      expect(screen.getAllByText(/USD$/).length).toBeGreaterThan(0);
    });
  });

  it("labels the unit price in the security's currency, not the account's", async () => {
    // A EUR security sold from a CAD account: the price is the raw transaction
    // value in the security's currency, while proceeds/basis/gain beside it are
    // the server's conversion into the account's. Labelling the price with the
    // account's (or the reader's) currency is issue #1394's mislabel, and it is
    // what `fmtValue(entry.price)` did here.
    mockGetInvestmentAccounts.mockResolvedValue([
      { id: 'acc-1', name: 'TFSA', currencyCode: 'CAD', accountSubType: 'INVESTMENT_CASH' },
    ]);
    mockGetRealizedGains.mockResolvedValue([
      gainEntry({ securityCurrencyCode: 'EUR', price: 110, accountCurrencyCode: 'CAD' }),
    ]);
    render(<RealizedGainsReport />);
    await waitFor(() => expect(screen.getByTitle('Table')).toBeInTheDocument());
    await act(async () => { fireEvent.click(screen.getByTitle('Table')); });

    await waitFor(() => {
      expect(screen.getByText('$110.00 EUR')).toBeInTheDocument();
    });
    // The proceeds are the account's currency, so they carry no foreign suffix
    // (the figure appears in the KPI card and in the row).
    expect(screen.getAllByText('$5500.00').length).toBeGreaterThan(0);
    expect(screen.queryByText('$5500.00 CAD')).not.toBeInTheDocument();
  });

  it("names the pair the server could not resolve, not the account's currency (issue #2106)", async () => {
    mockGetInvestmentAccounts.mockResolvedValue([]);
    mockGetRealizedGains.mockResolvedValue([
      gainEntry({
        accountCurrencyCode: 'USD',
        securityCurrencyCode: 'EUR',
        inReportingCurrency: {
          currency: 'CAD',
          proceeds: null,
          costBasis: null,
          realizedGain: null,
          missingRatePairs: ['EUR->CAD'],
        },
      }),
    ]);
    render(<RealizedGainsReport />);

    const note = await screen.findByText(/EUR/, { selector: 'p' });
    expect(note.textContent).not.toMatch(/\bUSD\b/);
  });

  it("reads the server's reporting-currency figures for All Accounts (issue #2106)", async () => {
    mockGetInvestmentAccounts.mockResolvedValue([]);
    // 1,000 USD of proceeds against an 800 USD basis; in CAD the basis is what
    // the shares cost when bought (1,040) and the proceeds what the sale paid
    // (1,400), so the gain is 360 CAD -- not 200 at any one rate.
    mockGetRealizedGains.mockResolvedValue([
      gainEntry({
        accountCurrencyCode: 'USD',
        proceeds: 1000,
        costBasis: 800,
        realizedGain: 200,
        inReportingCurrency: { currency: 'CAD', proceeds: 1400, costBasis: 1040, realizedGain: 360 },
      }),
    ]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByText('Total Proceeds')).toBeInTheDocument();
    });
    expect(screen.getAllByText('$1400.00').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\$360\.00/).length).toBeGreaterThan(0);
    expect(screen.queryByText('$1000.00')).not.toBeInTheDocument();
  });

  it('exercises sort headers on security and sells tables', async () => {
    mockGetRealizedGains.mockResolvedValue([
      gainEntry({ transactionId: 'sell-bbb', symbol: 'BBB', securityName: 'Bravo', transactionDate: '2024-02-15', quantity: 5, price: 100, proceeds: 500, costBasis: 400, realizedGain: 100, accountCurrencyCode: 'CAD' }),
      gainEntry({ transactionId: 'sell-aaa', symbol: 'AAA', securityName: 'Alpha', transactionDate: '2024-01-15', quantity: 10, price: 50, proceeds: 500, costBasis: 600, realizedGain: -100, accountCurrencyCode: 'CAD' }),
      gainEntry({ transactionId: 'sell-ccc', symbol: 'CCC', securityName: 'Charlie', transactionDate: '2024-03-15', quantity: 2, price: 200, proceeds: 400, costBasis: 300, realizedGain: 100, accountCurrencyCode: 'CAD' }),
    ]);
    const { container } = render(<RealizedGainsReport />);
    await waitFor(() => expect(screen.getByTitle('Table')).toBeInTheDocument());
    // Switch to security table view.
    fireEvent.click(screen.getByTitle('Table'));
    await waitFor(() => expect(container.querySelector('table')).toBeInTheDocument());
    // First table = securities (Symbol/Trades/Proceeds/Cost Basis/Gain) summary.
    // Second table = individual sell transactions.
    const tableCount = container.querySelectorAll('table').length;
    for (let t = 0; t < tableCount; t += 1) {
      const tableNow = container.querySelectorAll('table')[t];
      const headerCount = tableNow.querySelectorAll('thead th').length;
      for (let i = 0; i < headerCount; i += 1) {
        const ths = container.querySelectorAll('table')[t].querySelectorAll('thead th');
        if (!ths[i]) break;
        fireEvent.click(ths[i]);
      }
      for (let i = 0; i < headerCount; i += 1) {
        const ths = container.querySelectorAll('table')[t].querySelectorAll('thead th');
        if (!ths[i]) break;
        fireEvent.click(ths[i]);
      }
    }
  });

  it('restores the persisted account selection', async () => {
    window.localStorage.setItem(
      'monize-reports-realized-gains-accounts',
      JSON.stringify(['acc-1']),
    );
    mockGetRealizedGains.mockResolvedValue([]);
    mockGetInvestmentAccounts.mockResolvedValue([{ id: 'acc-1', name: 'TFSA', currencyCode: 'CAD', accountSubType: 'INVESTMENT_CASH' }]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(mockGetRealizedGains).toHaveBeenCalledWith(
        expect.objectContaining({ accountIds: 'acc-1' }),
      );
    });
  });
});

describe('RealizedGainsReport: a reload is not the previous answer', () => {
  const answer = [gainEntry()];

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetInvestmentAccounts.mockResolvedValue([]);
    mockRange.end = '2026-01-01';
  });

  async function loadThenChangeRange(next: () => unknown) {
    mockGetRealizedGains.mockResolvedValue(answer);
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<RealizedGainsReport />);
    });
    await waitFor(() =>
      expect(screen.getByTestId('export-pdf')).toHaveAttribute('data-disabled', 'false'),
    );

    mockGetRealizedGains.mockImplementation(next);
    mockRange.end = '2026-02-01';
    await act(async () => {
      view.rerender(<RealizedGainsReport />);
    });
    await waitFor(() =>
      expect(mockGetRealizedGains).toHaveBeenLastCalledWith(
        expect.objectContaining({ endDate: '2026-02-01' }),
      ),
    );
  }

  it('disables the export while the next request is pending', async () => {
    await loadThenChangeRange(() => new Promise(() => {}));
    expect(screen.getByTestId('export-pdf')).toHaveAttribute('data-disabled', 'true');
  });
});

describe('RealizedGainsReport grouping (issue #3097)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRange.end = '2026-01-01';
  });

  const twoMonths = () => [
    gainEntry(),
    gainEntry({
      transactionId: 'sell-2',
      transactionDate: '2025-06-28',
      symbol: 'MSFT',
      securityName: 'Microsoft Corp.',
      proceeds: 3300,
      costBasis: 3000,
      realizedGain: 300,
    }),
    gainEntry({
      transactionId: 'sell-3',
      transactionDate: '2025-08-02',
      proceeds: 1000,
      costBasis: 1200,
      realizedGain: -200,
    }),
  ];

  const renderLoaded = async (entries: unknown[]) => {
    mockGetRealizedGains.mockResolvedValue(entries);
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<RealizedGainsReport />);
    await waitFor(() => {
      expect(screen.getByRole('group', { name: 'Group by' })).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByText('Realized Gains by Security')).toBeInTheDocument();
    });
  };

  it('puts the view switch just left of refresh/export, and the grouping on a row of its own', async () => {
    await renderLoaded(twoMonths());
    const grouping = screen.getByRole('group', { name: 'Group by' });
    const viewToggle = screen.getByTitle('Table').parentElement as HTMLElement;
    const toolbar = document.querySelector('[data-report-toolbar]') as HTMLElement;
    const leading = toolbar.querySelector('[data-report-toolbar-leading]') as HTMLElement;
    const trailing = toolbar.querySelector('[data-report-toolbar-trailing]') as HTMLElement;
    // First row: account and range at the left; the view switch, then directly
    // the refresh/export actions, at the right (issues #3097, #3098).
    expect(leading).toContainElement(screen.getByTestId('date-range-selector'));
    expect(trailing).toContainElement(viewToggle);
    const actions = viewToggle.nextElementSibling as HTMLElement;
    expect(actions).toContainElement(screen.getByTestId('export-dropdown'));
    expect(trailing.className).toMatch(/sm:ml-auto/);
    // The grouping is on the second row, not the first.
    expect(toolbar.querySelector('[data-report-toolbar-secondary]')).toContainElement(grouping);
    expect(leading).not.toContainElement(grouping);
    expect(trailing).not.toContainElement(grouping);
  });

  it('groups by security by default and offers no month/year choice', async () => {
    await renderLoaded(twoMonths());
    const grouping = screen.getByRole('group', { name: 'Group by' });
    expect(within(grouping).getByRole('button', { name: 'Security' })).toHaveAttribute('aria-pressed', 'true');
    // The month/year choice keeps its space, hidden, so the row does not reflow.
    expect(screen.queryByRole('group', { name: 'Date grouping' })).not.toBeInTheDocument();
    const periods = document.querySelector('[aria-label="Date grouping"]') as HTMLElement;
    expect(periods).not.toBeNull();
    expect(periods).toHaveAttribute('aria-hidden', 'true');
    expect(periods.className).toMatch(/\binvisible\b/);
    for (const button of within(periods).getAllByRole('button', { hidden: true })) {
      expect(button).toBeDisabled();
    }
  });

  it('tells a month of unknown gain apart from a month with no sales', async () => {
    await renderLoaded([
      gainEntry({ transactionDate: '2025-06-15', costBasis: null, realizedGain: null }),
      gainEntry({ transactionId: 'sell-2', transactionDate: '2025-08-02' }),
    ]);
    await act(async () => {
      fireEvent.click(within(screen.getByRole('group', { name: 'Group by' })).getByRole('button', { name: 'Date' }));
    });
    const periods = screen.getByRole('group', { name: 'Date grouping' });
    expect(periods).not.toHaveAttribute('aria-hidden');
    expect(periods.className).not.toMatch(/\binvisible\b/);
    // June holds a sale of unknown cost; July had no sales and is not named.
    const note = screen.getByTestId('unknown-periods-note');
    expect(note).toHaveTextContent(/No bar is drawn for Jun 2025: it holds a sale of unknown cost/);
    expect(note).not.toHaveTextContent('Jul 2025');
  });

  it('groups the summary by month, summing each month across securities', async () => {
    await renderLoaded(twoMonths());
    await act(async () => {
      fireEvent.click(within(screen.getByRole('group', { name: 'Group by' })).getByRole('button', { name: 'Date' }));
    });
    // A short span defaults to months.
    const periods = screen.getByRole('group', { name: 'Date grouping' });
    expect(within(periods).getByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Realized Gains by Month')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTitle('Table'));
    });
    const table = screen.getAllByRole('table')[0];
    expect(within(table).getAllByText('Period').length).toBeGreaterThan(0);
    // June: AAPL 500 + MSFT 300; August: -200. No security names.
    const june = within(table).getByText('Jun 2025').closest('tr') as HTMLElement;
    expect(within(june).getByText('+$800.00')).toBeInTheDocument();
    expect(within(june).getByText('$8800.00')).toBeInTheDocument();
    const august = within(table).getByText('Aug 2025').closest('tr') as HTMLElement;
    expect(within(august).getByText('$-200.00')).toBeInTheDocument();
    expect(within(table).queryByText('Apple Inc.')).not.toBeInTheDocument();
  });

  it('groups by year when the reader picks it', async () => {
    await renderLoaded(twoMonths());
    await act(async () => {
      fireEvent.click(within(screen.getByRole('group', { name: 'Group by' })).getByRole('button', { name: 'Date' }));
    });
    await act(async () => {
      fireEvent.click(within(screen.getByRole('group', { name: 'Date grouping' })).getByRole('button', { name: 'Year' }));
    });
    expect(screen.getByText('Realized Gains by Year')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTitle('Table'));
    });
    const table = screen.getAllByRole('table')[0];
    const year = within(table).getByText('2025').closest('tr') as HTMLElement;
    expect(within(year).getByText('+$600.00')).toBeInTheDocument();
  });

  it('defaults to years when the sales span more than two years', async () => {
    await renderLoaded([
      gainEntry({ transactionDate: '2021-03-01' }),
      gainEntry({ transactionId: 'sell-2', transactionDate: '2025-06-15' }),
    ]);
    await act(async () => {
      fireEvent.click(within(screen.getByRole('group', { name: 'Group by' })).getByRole('button', { name: 'Date' }));
    });
    const periods = screen.getByRole('group', { name: 'Date grouping' });
    expect(within(periods).getByRole('button', { name: 'Year' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Realized Gains by Year')).toBeInTheDocument();
  });
});
