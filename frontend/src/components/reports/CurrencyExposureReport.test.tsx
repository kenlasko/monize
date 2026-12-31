import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@/test/render';
import { CurrencyExposureReport } from './CurrencyExposureReport';

vi.mock('@/lib/pdf-export', () => ({
  exportToPdf: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrencyCompact: (n: number) => `$${n.toFixed(0)}`,
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
    }),
  };
});
vi.mock('@/hooks/useExchangeRates', async () => {
  const { withExactConversion } = await import('@/test/exact-conversion');
  return {
  useExchangeRates: () =>
    withExactConversion({
    defaultCurrency: 'CAD',
    convertToDefault: (amount: number) => amount,
    getRate: (currency: string) => currency === 'CAD' ? 1 : 1.365,
  }),
};
});

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div data-testid="responsive-container">{children}</div>,
  PieChart: ({ children }: any) => <div data-testid="pie-chart">{children}</div>,
  Pie: () => null,
  Cell: () => null,
  Tooltip: ({ content }: any) => {
    if (content && content.type) {
      const C = content.type;
      const baseProps = content.props || {};
      try {
        return (
          <div>
            <C {...baseProps} active={true} payload={[{ payload: { name: 'CAD', currency: 'CAD', nativeValue: 100, convertedValue: 100, value: 100, percentage: 50, count: 2 } }]} />
            <C {...baseProps} active={false} payload={[]} />
          </div>
        );
      } catch { return null; }
    }
    return null;
  },
  Legend: () => null,
}));

const mockGetPortfolioSummary = vi.fn();
const mockGetInvestmentAccounts = vi.fn();

vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    getPortfolioSummary: (...args: any[]) => mockGetPortfolioSummary(...args),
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

const mockHoldings = [
  {
    id: 'h-1',
    accountId: 'acc-1',
    securityId: 's-1',
    symbol: 'AAPL',
    name: 'Apple Inc.',
    securityType: 'STOCK',
    currencyCode: 'USD',
    quantity: 10,
    averageCost: 150,
    costBasis: 1500,
    currentPrice: 180,
    marketValue: 1800,
    gainLoss: 300,
    gainLossPercent: 20,
  },
  {
    id: 'h-2',
    accountId: 'acc-1',
    securityId: 's-2',
    symbol: 'RY.TO',
    name: 'Royal Bank of Canada',
    securityType: 'STOCK',
    currencyCode: 'CAD',
    quantity: 20,
    averageCost: 120,
    costBasis: 2400,
    currentPrice: 140,
    marketValue: 2800,
    gainLoss: 400,
    gainLossPercent: 16.67,
  },
  {
    id: 'h-3',
    accountId: 'acc-1',
    securityId: 's-3',
    symbol: 'TD.TO',
    name: 'Toronto-Dominion Bank',
    securityType: 'STOCK',
    currencyCode: 'CAD',
    quantity: 15,
    averageCost: 80,
    costBasis: 1200,
    currentPrice: 90,
    marketValue: 1350,
    gainLoss: 150,
    gainLossPercent: 12.5,
  },
];

const mockAccounts = [
  { id: 'acc-1', name: 'TFSA', accountSubType: 'INVESTMENT_BROKERAGE' },
  { id: 'acc-2', name: 'Cash Reserve', accountSubType: 'INVESTMENT_CASH' },
];

describe('CurrencyExposureReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows loading state initially', () => {
    mockGetPortfolioSummary.mockReturnValue(new Promise(() => {}));
    mockGetInvestmentAccounts.mockReturnValue(new Promise(() => {}));
    render(<CurrencyExposureReport />);
    expect(document.querySelector('.animate-pulse')).toBeTruthy();
  });

  it('renders empty state when no holdings', async () => {
    mockGetPortfolioSummary.mockResolvedValue({ holdings: [] });
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<CurrencyExposureReport />);
    await waitFor(() => {
      expect(screen.getByText(/No investment holdings found/)).toBeInTheDocument();
    });
  });

  it('keeps its account filter on screen when the filter leaves nothing', async () => {
    window.localStorage.setItem('monize-reports-currency-exposure-accounts', JSON.stringify({ accountIds: [], accountTypes: ['LOAN'] }));
    mockGetPortfolioSummary.mockResolvedValue({ holdings: [] });
    mockGetInvestmentAccounts.mockResolvedValue(mockAccounts);
    await act(async () => {
      render(<CurrencyExposureReport />);
    });
    expect(await screen.findByText(/No investment holdings/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Filter by account:/ })).toHaveTextContent('No accounts');
    window.localStorage.removeItem('monize-reports-currency-exposure-accounts');
  });

  it('renders summary cards with data', async () => {
    mockGetPortfolioSummary.mockResolvedValue({ holdings: mockHoldings });
    mockGetInvestmentAccounts.mockResolvedValue(mockAccounts);
    render(<CurrencyExposureReport />);
    await waitFor(() => {
      expect(screen.getByText('Total Portfolio')).toBeInTheDocument();
    });
    expect(screen.getByText('Currencies')).toBeInTheDocument();
    expect(screen.getByText(/Home Currency/)).toBeInTheDocument();
    expect(screen.getByText('Foreign Exposure')).toBeInTheDocument();
  });

  it('renders pie chart', async () => {
    mockGetPortfolioSummary.mockResolvedValue({ holdings: mockHoldings });
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<CurrencyExposureReport />);
    await waitFor(() => {
      expect(screen.getByText('Currency Allocation')).toBeInTheDocument();
    });
    expect(screen.getByTestId('pie-chart')).toBeInTheDocument();
  });

  it('renders data table with currency rows', async () => {
    mockGetPortfolioSummary.mockResolvedValue({ holdings: mockHoldings });
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<CurrencyExposureReport />);
    await waitFor(() => {
      expect(screen.getAllByText('CAD').length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getByText('USD')).toBeInTheDocument();
  });

  it('keeps content and the account dropdown mounted while a filter change reloads', async () => {
    mockGetPortfolioSummary.mockResolvedValueOnce({ holdings: mockHoldings });
    mockGetInvestmentAccounts.mockResolvedValue(mockAccounts);
    render(<CurrencyExposureReport />);
    await waitFor(() => {
      expect(screen.getByText('Total Portfolio')).toBeInTheDocument();
    });

    // The reload triggered by the filter change hangs so isLoading stays true
    // throughout the assertions below.
    mockGetPortfolioSummary.mockReturnValueOnce(new Promise(() => {}));

    fireEvent.click(screen.getByRole('button', { name: /^Filter by account:/ }));
    await act(async () => {
      fireEvent.click(screen.getByText('TFSA'));
    });

    // Wait for the debounced reload to actually fire (second summary fetch).
    await waitFor(() => {
      expect(mockGetPortfolioSummary).toHaveBeenCalledTimes(2);
    });

    // Mid-reload the report must update in place: existing content and the open
    // account dropdown stay mounted instead of being replaced by the full-page
    // skeleton (which would close the dropdown).
    expect(screen.getByText('Total Portfolio')).toBeInTheDocument();
    expect(document.querySelector('.animate-pulse')).toBeFalsy();
    expect(screen.getByText('Select All')).toBeInTheDocument();
  });

  it('shows correct number of currencies', async () => {
    mockGetPortfolioSummary.mockResolvedValue({ holdings: mockHoldings });
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<CurrencyExposureReport />);
    await waitFor(() => {
      // "Currencies" label in summary card should exist, and "2" appears multiple places
      expect(screen.getByText('Currencies')).toBeInTheDocument();
      expect(screen.getAllByText('2').length).toBeGreaterThanOrEqual(1);
    });
  });

  it('renders table with exchange rate column', async () => {
    mockGetPortfolioSummary.mockResolvedValue({ holdings: mockHoldings });
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<CurrencyExposureReport />);
    await waitFor(() => {
      // The label appears three times below `sm`: once in the phone sort strip,
      // once in the column header row, and once as the caption the rate cell
      // carries in each wrapped row. jsdom applies no media queries, so all
      // three are in the DOM here -- hence `getAllByText`.
      expect(screen.getAllByText(/Rate to CAD/).length).toBeGreaterThan(0);
    });
  });

  it('renders table footer with totals', async () => {
    mockGetPortfolioSummary.mockResolvedValue({ holdings: mockHoldings });
    mockGetInvestmentAccounts.mockResolvedValue([]);
    render(<CurrencyExposureReport />);
    await waitFor(() => {
      expect(screen.getByText('Total')).toBeInTheDocument();
    });
    expect(screen.getByText('100%')).toBeInTheDocument();
  });

  it('reads each currency and the total once from the exact sum (issue #2414)', async () => {
    // Two CAD holdings of 1.0007 and 1.0143 add to 2.0149999999999997 in
    // doubles, which read $2.01; the exact sum, 2.015, reads $2.02.
    mockGetPortfolioSummary.mockResolvedValue({
      holdings: [
        { ...mockHoldings[1], marketValue: 1.0007 },
        { ...mockHoldings[2], marketValue: 1.0143 },
      ],
    });
    mockGetInvestmentAccounts.mockResolvedValue([]);
    const { container } = render(<CurrencyExposureReport />);
    await waitFor(() => expect(screen.getByText('Total')).toBeInTheDocument());
    expect(container.querySelector('tfoot')?.textContent).toContain('$2.02');
    expect(screen.queryByText('$2.01')).not.toBeInTheDocument();
  });

  it('hides cash accounts from account filter dropdown', async () => {
    mockGetPortfolioSummary.mockResolvedValue({ holdings: mockHoldings });
    mockGetInvestmentAccounts.mockResolvedValue(mockAccounts);
    render(<CurrencyExposureReport />);
    const trigger = await screen.findByRole('button', { name: /^Filter by account:/ });

    fireEvent.click(trigger);
    expect(screen.getByText('TFSA')).toBeInTheDocument();
    expect(screen.queryByText('Cash Reserve')).not.toBeInTheDocument();
  });

  it('reflects the selected account in the filter trigger', async () => {
    mockGetPortfolioSummary.mockResolvedValue({ holdings: mockHoldings });
    mockGetInvestmentAccounts.mockResolvedValue(mockAccounts);
    render(<CurrencyExposureReport />);
    const trigger = await screen.findByRole('button', { name: /^Filter by account:/ });

    fireEvent.click(trigger);
    await act(async () => { fireEvent.click(screen.getByText('TFSA')); });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Filter by account:/ })).toHaveTextContent('TFSA');
    });
  });

  it('exports pdf', async () => {
    const { exportToPdf } = await import('@/lib/pdf-export');
    (exportToPdf as any).mockClear();
    mockGetPortfolioSummary.mockResolvedValue({ holdings: mockHoldings });
    mockGetInvestmentAccounts.mockResolvedValue(mockAccounts);
    render(<CurrencyExposureReport />);
    await waitFor(() => {
      expect(screen.getByText('Total Portfolio')).toBeInTheDocument();
    });
    const exportBtn = screen.getByRole('button', { name: /export/i });
    await act(async () => { fireEvent.click(exportBtn); });
    const pdfBtn = screen.queryByText(/PDF/i);
    if (pdfBtn) {
      await act(async () => { fireEvent.click(pdfBtn); });
    }
    expect(exportToPdf).toHaveBeenCalled();
  });

  it('handles error in loadData', async () => {
    mockGetPortfolioSummary.mockRejectedValue(new Error('boom'));
    mockGetInvestmentAccounts.mockRejectedValue(new Error('boom'));
    render(<CurrencyExposureReport />);
    await waitFor(() => {
      expect(screen.getByText(/Failed to load report data/)).toBeInTheDocument();
    });
  });

  it('clears the account filter via the Clear action', async () => {
    mockGetPortfolioSummary.mockResolvedValue({ holdings: mockHoldings });
    mockGetInvestmentAccounts.mockResolvedValue(mockAccounts);
    render(<CurrencyExposureReport />);
    const trigger = await screen.findByRole('button', { name: /^Filter by account:/ });
    fireEvent.click(trigger);
    await act(async () => { fireEvent.click(screen.getByText('TFSA')); });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Filter by account:/ })).toHaveTextContent('TFSA');
    });
    await act(async () => { fireEvent.click(screen.getByText('Clear')); });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Filter by account:/ })).toHaveTextContent('All Accounts');
    });
  });

  it('closes dropdown when clicking outside', async () => {
    mockGetPortfolioSummary.mockResolvedValue({ holdings: mockHoldings });
    mockGetInvestmentAccounts.mockResolvedValue(mockAccounts);
    render(<CurrencyExposureReport />);
    const trigger = await screen.findByRole('button', { name: /^Filter by account:/ });

    fireEvent.click(trigger);
    expect(screen.getByText('TFSA')).toBeInTheDocument();

    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(screen.queryByText('TFSA')).not.toBeInTheDocument());
  });

  it('exercises every sortable column on the currency exposure table', async () => {
    mockGetPortfolioSummary.mockResolvedValue({ holdings: mockHoldings });
    mockGetInvestmentAccounts.mockResolvedValue(mockAccounts);
    let container!: HTMLElement;
    await act(async () => {
      ({ container } = render(<CurrencyExposureReport />));
    });
    await waitFor(() => expect(container.querySelector('table')).toBeInTheDocument());
    const headerCount = container.querySelectorAll('table thead th').length;
    expect(headerCount).toBeGreaterThan(0);
    // Two passes flip every column through ascending and descending ordering,
    // covering each branch of the sort comparator switch.
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 0; i < headerCount; i += 1) {
        const ths = container.querySelectorAll('table thead th');
        if (!ths[i]) break;
        await act(async () => { fireEvent.click(ths[i]); });
      }
    }
  });

  it('builds the export rows through the PDF export pipeline', async () => {
    const { exportToPdf } = await import('@/lib/pdf-export');
    (exportToPdf as any).mockClear();
    mockGetPortfolioSummary.mockResolvedValue({ holdings: mockHoldings });
    mockGetInvestmentAccounts.mockResolvedValue(mockAccounts);
    render(<CurrencyExposureReport />);
    await waitFor(() => {
      expect(screen.getByText('Total Portfolio')).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    });
    await waitFor(() => expect(exportToPdf).toHaveBeenCalledTimes(1));
    const arg = (exportToPdf as any).mock.calls[0][0];
    expect(arg.title).toBe('Currency Exposure');
    expect(arg.filename).toBe('currency-exposure');
    // USD and CAD holdings both present; USD uses the mocked 1.365 rate, CAD is
    // the home currency so it renders the fixed unity rate string, at the
    // six decimals every rate is displayed with.
    const rateColumn = arg.tableData.rows.map((r: string[]) => r[2]);
    expect(rateColumn).toContain('1.000000');
    expect(rateColumn).toContain('1.365000');
    expect(arg.chartLegend.length).toBeGreaterThan(0);
  });


  it('restores the persisted account selection', async () => {
    window.localStorage.setItem(
      'monize-reports-currency-exposure-accounts',
      JSON.stringify(['acc-1']),
    );
    mockGetPortfolioSummary.mockResolvedValue({ holdings: [] });
    mockGetInvestmentAccounts.mockResolvedValue([{ id: 'acc-1', name: 'TFSA', currencyCode: 'CAD', accountSubType: 'INVESTMENT_BROKERAGE' }]);
    render(<CurrencyExposureReport />);
    await waitFor(() => {
      expect(mockGetPortfolioSummary).toHaveBeenCalledWith(['acc-1']);
    });
  });
});
