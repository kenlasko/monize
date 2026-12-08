import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, render, screen, waitFor, fireEvent } from '@/test/render';
import { usePreferencesStore } from '@/store/preferencesStore';
import { afterEach } from 'vitest';
import { TaxSummaryReport } from './TaxSummaryReport';

const mockExportToCsv = vi.fn();
vi.mock('@/lib/csv-export', () => ({
  exportToCsv: (...args: any[]) => mockExportToCsv(...args),
}));

const mockExportToPdf = vi.fn().mockResolvedValue(undefined);
vi.mock('@/lib/pdf-export', () => ({
  exportToPdf: (...args: any[]) => mockExportToPdf(...args),
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
      formatCurrencyCompact: (n: number) => `$${n.toFixed(0)}`,
      defaultCurrency: 'CAD',
    }),
  };
});
const mockGetTaxSummary = vi.fn();

vi.mock('@/lib/built-in-reports', () => ({
  builtInReportsApi: {
    getTaxSummary: (...args: any[]) => mockGetTaxSummary(...args),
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

describe('TaxSummaryReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows loading state initially', () => {
    mockGetTaxSummary.mockReturnValue(new Promise(() => {}));
    render(<TaxSummaryReport />);
    expect(document.querySelector('.animate-pulse')).toBeTruthy();
  });

  it('renders summary cards and sections with data', async () => {
    mockGetTaxSummary.mockResolvedValue({
      incomeBySource: [{ name: 'Employment', total: 60000 }],
      deductibleExpenses: [{ name: 'Medical', total: 2000 }],
      allExpenses: [{ name: 'Groceries', total: 5000 }],
      totals: { income: 60000, expenses: 5000, deductible: 2000 },
    });
    render(<TaxSummaryReport />);
    await waitFor(() => {
      expect(screen.getAllByText('Total Income').length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getAllByText('Total Expenses').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Potential Deductions')).toBeInTheDocument();
    expect(screen.getByText('Income by Source')).toBeInTheDocument();
    expect(screen.getByText('Employment')).toBeInTheDocument();
    expect(screen.getByText('Medical')).toBeInTheDocument();
  });

  it('renders disclaimer notice', async () => {
    mockGetTaxSummary.mockResolvedValue({
      incomeBySource: [],
      deductibleExpenses: [],
      allExpenses: [],
      totals: { income: 0, expenses: 0, deductible: 0 },
    });
    render(<TaxSummaryReport />);
    await waitFor(() => {
      expect(screen.getByText('For Reference Only')).toBeInTheDocument();
    });
  });

  it('renders year selector', async () => {
    mockGetTaxSummary.mockResolvedValue({
      incomeBySource: [],
      deductibleExpenses: [],
      allExpenses: [],
      totals: { income: 0, expenses: 0, deductible: 0 },
    });
    render(<TaxSummaryReport />);
    await waitFor(() => {
      expect(screen.getByText('Tax Year:')).toBeInTheDocument();
    });
  });

  it('renders empty income message', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-15T12:00:00Z'));
    try {
      mockGetTaxSummary.mockResolvedValue({
        incomeBySource: [],
        deductibleExpenses: [],
        allExpenses: [],
        totals: { income: 0, expenses: 0, deductible: 0 },
      });
      render(<TaxSummaryReport />);
      // No preference row yet: the default July start, so mid-August 2026 is FY2027.
      await waitFor(() => {
        expect(screen.getByText('No income recorded for FY2027')).toBeInTheDocument();
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders empty deductible expenses message', async () => {
    mockGetTaxSummary.mockResolvedValue({
      incomeBySource: [{ name: 'Salary', total: 50000 }],
      deductibleExpenses: [],
      allExpenses: [],
      totals: { income: 50000, expenses: 0, deductible: 0 },
    });
    render(<TaxSummaryReport />);
    await waitFor(() => {
      expect(screen.getByText(/No spending in categories marked as tax deductible/)).toBeInTheDocument();
    });
  });

  it('renders income and deduction totals at bottom of tables', async () => {
    mockGetTaxSummary.mockResolvedValue({
      incomeBySource: [{ name: 'Employment', total: 60000 }],
      deductibleExpenses: [{ name: 'Medical', total: 2000 }],
      allExpenses: [{ name: 'Groceries', total: 5000 }],
      totals: { income: 60000, expenses: 5000, deductible: 2000 },
    });
    render(<TaxSummaryReport />);
    await waitFor(() => {
      expect(screen.getByText('Total Potential Deductions')).toBeInTheDocument();
    });
    expect(screen.getByText('All Expenses by Category')).toBeInTheDocument();
    expect(screen.getByText('Groceries')).toBeInTheDocument();
  });

  it('shows a retryable error when the API call fails', async () => {
    mockGetTaxSummary.mockRejectedValue(new Error('Network error'));
    render(<TaxSummaryReport />);
    await waitFor(() => {
      expect(screen.getByText('Try Again')).toBeInTheDocument();
    });
  });

  it('triggers CSV export with header rows', async () => {
    mockGetTaxSummary.mockResolvedValue({
      incomeBySource: [{ name: 'Employment', total: 60000 }],
      deductibleExpenses: [{ name: 'Medical', total: 2000 }],
      allExpenses: [{ name: 'Groceries', total: 5000 }],
      totals: { income: 60000, expenses: 5000, deductible: 2000 },
    });
    render(<TaxSummaryReport />);
    await waitFor(() => expect(screen.getByText('Total Potential Deductions')).toBeInTheDocument());
    // Open the export dropdown then click the CSV item.
    const exportBtn = screen.getByRole('button', { name: /export/i });
    fireEvent.click(exportBtn);
    const csvBtn = screen.queryByText(/CSV/i);
    if (csvBtn) {
      fireEvent.click(csvBtn);
      expect(mockExportToCsv).toHaveBeenCalled();
    }
  });

  it('triggers PDF export with summary cards', async () => {
    mockGetTaxSummary.mockResolvedValue({
      incomeBySource: [{ name: 'Employment', total: 60000 }],
      deductibleExpenses: [{ name: 'Medical', total: 2000 }],
      allExpenses: [{ name: 'Groceries', total: 5000 }],
      totals: { income: 60000, expenses: 5000, deductible: 2000 },
    });
    render(<TaxSummaryReport />);
    await waitFor(() => expect(screen.getByText('Total Potential Deductions')).toBeInTheDocument());
    const exportBtn = screen.getByRole('button', { name: /export/i });
    fireEvent.click(exportBtn);
    const pdfBtn = screen.queryByText(/PDF/i);
    if (pdfBtn) {
      fireEvent.click(pdfBtn);
      await waitFor(() => expect(mockExportToPdf).toHaveBeenCalled());
    }
  });

  it('marks every headline total a subtotal and never shows a null as 0.00', async () => {
    mockGetTaxSummary.mockResolvedValue({
      incomeBySource: [{ name: 'Employment', total: 50 }],
      deductibleExpenses: [{ name: 'Medical', total: 50 }],
      allExpenses: [{ name: 'Groceries', total: 50 }],
      totals: {
        income: null,
        expenses: null,
        deductible: null,
        knownIncome: 50,
        knownExpenses: 50,
        knownDeductible: 50,
      },
      currency: 'CAD',
      missingCurrencies: ['JPY'],
      excludedCount: 1,
    });
    render(<TaxSummaryReport />);
    await waitFor(() => expect(screen.getAllByTestId('partial-total').length).toBeGreaterThan(0));
    // Three cards plus the three section footers.
    expect(screen.getAllByTestId('partial-total')).toHaveLength(6);
    expect(screen.getAllByText('$50.00', { selector: 'span, div' }).length).toBeGreaterThan(0);
    expect(screen.queryByText('$0.00')).not.toBeInTheDocument();
  });

  it('exports the known figure labelled as partial, never a bare total', async () => {
    mockGetTaxSummary.mockResolvedValue({
      incomeBySource: [{ name: 'Employment', total: 50 }],
      deductibleExpenses: [],
      allExpenses: [],
      totals: {
        income: null,
        expenses: null,
        deductible: null,
        knownIncome: 50,
        knownExpenses: 0,
        knownDeductible: 0,
      },
      currency: 'CAD',
      missingCurrencies: ['JPY'],
      excludedCount: 1,
    });
    render(<TaxSummaryReport />);
    await waitFor(() => expect(screen.getAllByTestId('partial-total').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    fireEvent.click(screen.getByText(/CSV/i));
    const rows = mockExportToCsv.mock.calls[0][2] as unknown[][];
    const totalIncomeRow = rows.find((r) => r[0] === 'Totals' && /income/i.test(String(r[1])));
    expect(totalIncomeRow?.[1]).toMatch(/partial/i);
    expect(totalIncomeRow?.[2]).toBe(50);
  });
});

describe('TaxSummaryReport: the financial year', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    usePreferencesStore.setState({ preferences: null });
  });

  const empty = {
    incomeBySource: [],
    deductibleExpenses: [],
    allExpenses: [],
    totals: { income: 0, expenses: 0, deductible: 0 },
  };

  it('labels each year FY and shows the range the server reported', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-10T12:00:00Z'));
    usePreferencesStore.setState({ preferences: { financialYearStartMonth: 7, dateFormat: 'YYYY-MM-DD' } as never });
    mockGetTaxSummary.mockResolvedValue({ ...empty, startDate: '2025-07-01', endDate: '2026-06-30' });
    await act(async () => {
      render(<TaxSummaryReport />);
    });
    expect(mockGetTaxSummary).toHaveBeenCalledWith(2026);
    const options = Array.from(screen.getByRole('combobox').querySelectorAll('option')).map((o) => o.textContent);
    expect(options).toEqual(['FY2026', 'FY2025', 'FY2024', 'FY2023', 'FY2022']);
    expect(screen.getByText('2025-07-01 to 2026-06-30')).toBeInTheDocument();
  });

  it('keeps bare years for a January (calendar) start', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-10T12:00:00Z'));
    usePreferencesStore.setState({ preferences: { financialYearStartMonth: 1 } as never });
    mockGetTaxSummary.mockResolvedValue(empty);
    await act(async () => {
      render(<TaxSummaryReport />);
    });
    const options = Array.from(screen.getByRole('combobox').querySelectorAll('option')).map((o) => o.textContent);
    expect(options[0]).toBe('2026');
  });

  it('names the export after the financial year', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-10T12:00:00Z'));
    usePreferencesStore.setState({ preferences: { financialYearStartMonth: 7 } as never });
    mockGetTaxSummary.mockResolvedValue(empty);
    await act(async () => {
      render(<TaxSummaryReport />);
    });
    vi.useRealTimers();
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    fireEvent.click(screen.getByText(/CSV/i));
    expect(mockExportToCsv).toHaveBeenCalledWith('tax-summary-FY2026', expect.any(Array), expect.any(Array));
  });
});

describe('TaxSummaryReport: the user day', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    usePreferencesStore.setState({ preferences: null });
  });

  it.each([
    ['Pacific/Auckland', '2026-12-31T20:00:00Z', 1, 2027],
    ['America/Los_Angeles', '2027-01-01T03:00:00Z', 1, 2026],
    ['UTC', '2026-12-31T20:00:00Z', 1, 2026],
    // A July start: 00:30 on 1 July in Adelaide is FY2027 while UTC is still
    // on 30 June, FY2026.
    ['Australia/Adelaide', '2026-06-30T15:00:00Z', 7, 2027],
    ['UTC', '2026-06-30T15:00:00Z', 7, 2026],
  ])('%s opens on the tax year of the user today', async (timezone, instant, financialYearStartMonth, year) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(instant));
    usePreferencesStore.setState({ preferences: { timezone, financialYearStartMonth } as never });
    mockGetTaxSummary.mockReturnValue(new Promise(() => {}));
    await act(async () => {
      render(<TaxSummaryReport />);
    });
    expect(mockGetTaxSummary).toHaveBeenCalledWith(year);
  });
});
