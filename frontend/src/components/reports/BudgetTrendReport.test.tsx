import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@/test/render';
import { BudgetTrendReport } from './BudgetTrendReport';
import type { Budget, BudgetTrendPoint } from '@/types/budget';

const mockGetAll = vi.fn();
const mockGetTrend = vi.fn();
const mockExportToPdf = vi.fn();

// A fixed day, so the period selector's months are known: 1Y is Dec 2025 to
// Nov 2026.
vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => '2026-11-28' }));

const YEAR = { startMonth: '2025-12', endMonth: '2026-11' };

vi.mock('@/lib/budgets', () => ({
  budgetsApi: {
    getAll: (...args: any[]) => mockGetAll(...args),
    getTrend: (...args: any[]) => mockGetTrend(...args),
  },
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
      formatCurrencyCompact: (n: number) => `$${Math.round(n)}`,
      formatCurrencyAxis: (n: number) => `$${n}`,
      defaultCurrency: 'USD',
    }),
  };
});
// Two month surfaces, two formatters: the PDF's month column follows the
// user's date-format preference, the chart's axis localizes the month name.
vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ formatMonth: (monthKey: string) => `localized:${monthKey}` }),
}));

vi.mock('@/hooks/useChartMonthFormat', () => ({
  useChartMonthFormat: () => (monthKey: string) => `chartMonth:${monthKey}`,
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

vi.mock('@/lib/pdf-export', () => ({
  exportToPdf: (...args: any[]) => mockExportToPdf(...args),
}));

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  LineChart: ({ children }: any) => <div data-testid="line-chart">{children}</div>,
  Line: () => null,
  XAxis: ({ dataKey, tickFormatter }: any) => (
    <div data-testid={`x-axis-${dataKey}`}>{tickFormatter?.('2025-02')}</div>
  ),
  YAxis: () => null,
  CartesianGrid: () => null,
  Legend: () => null,
  Tooltip: ({ content }: any) => {
    const C = content;
    if (!C) return null;
    const samples = [
      { active: true, payload: [{ dataKey: 'budgeted', name: 'Budgeted', color: 'var(--chart-primary)', value: 1000 }, { dataKey: 'actual', name: 'Actual', color: 'var(--chart-income)', value: 900 }], label: '2025-02' },
      { active: false, payload: [], label: '' },
      { active: true, payload: [], label: 'empty' },
    ];
    return <div>{samples.map((s, i) => <div key={i}>{C(s)}</div>)}</div>;
  },
}));

const makeBudget = (overrides: Partial<Budget> = {}): Budget =>
  ({ id: 'b-1', name: 'Default', isActive: true, ...overrides } as Budget);

const makePoint = (
  monthKey: string,
  budgeted: number,
  actual: number,
): BudgetTrendPoint => ({
  monthKey,
  budgeted,
  actual,
  variance: actual - budgeted,
  percentUsed: budgeted > 0 ? Math.round((actual / budgeted) * 100) : 0,
});

async function renderReport() {
  let result: ReturnType<typeof render>;
  await act(async () => {
    result = render(<BudgetTrendReport />);
  });
  return result!;
}

describe('BudgetTrendReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExportToPdf.mockResolvedValue(undefined);
  });

  it('renders loading skeleton initially', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetTrend.mockReturnValue(new Promise(() => {}));
    let container: HTMLElement;
    await act(async () => {
      const r = render(<BudgetTrendReport />);
      container = r.container;
    });
    expect(container!.querySelector('.animate-pulse')).toBeTruthy();
  });

  it('renders no-budgets state', async () => {
    mockGetAll.mockResolvedValue([]);
    await renderReport();
    await waitFor(() => {
      expect(screen.getByText(/No budgets found/i)).toBeInTheDocument();
    });
  });

  it('falls back to first budget when no active', async () => {
    mockGetAll.mockResolvedValue([
      makeBudget({ id: 'a', isActive: false }),
      makeBudget({ id: 'b', isActive: false }),
    ]);
    mockGetTrend.mockResolvedValue([]);
    await renderReport();
    await waitFor(() => expect(mockGetTrend).toHaveBeenCalledWith('a', YEAR));
  });

  it('renders empty trend message', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetTrend.mockResolvedValue([]);
    await renderReport();
    await waitFor(() => {
      expect(screen.getByText(/No trend data available/i)).toBeInTheDocument();
    });
  });

  it('renders Improving trend with negative variance', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetTrend.mockResolvedValue([
      makePoint('2025-01', 1000, 1100),
      makePoint('2025-02', 1000, 900),
    ]);
    await renderReport();
    await waitFor(() => {
      expect(screen.getByText('Improving')).toBeInTheDocument();
    });
    // The AXIS uses the chart formatter, while the PDF table below still uses
    // the date preference -- two surfaces, deliberately not one formatter.
    expect(screen.getByTestId('x-axis-monthKey')).toHaveTextContent('chartMonth:2025-02');
    expect(screen.getByText('Avg Budgeted')).toBeInTheDocument();
  });

  it('renders Worsening trend with positive variance', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetTrend.mockResolvedValue([
      makePoint('2025-01', 1000, 900),
      makePoint('2025-02', 1000, 1200),
    ]);
    await renderReport();
    await waitFor(() => {
      expect(screen.getByText('Worsening')).toBeInTheDocument();
    });
  });

  it('switches budget and period and refetches the months the period covers', async () => {
    mockGetAll.mockResolvedValue([
      makeBudget({ id: 'b-1' }),
      makeBudget({ id: 'b-2', isActive: false }),
    ]);
    mockGetTrend.mockResolvedValue([]);
    await renderReport();
    await act(async () => {
      fireEvent.change(document.querySelectorAll('select')[0], { target: { value: 'b-2' } });
    });
    await waitFor(() => expect(mockGetTrend).toHaveBeenCalledWith('b-2', YEAR));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '5Y' })); });
    await waitFor(() =>
      expect(mockGetTrend).toHaveBeenLastCalledWith('b-2', { startMonth: '2021-12', endMonth: '2026-11' }),
    );
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'All Time' })); });
    await waitFor(() =>
      expect(mockGetTrend).toHaveBeenLastCalledWith('b-2', { startMonth: undefined, endMonth: '2026-11' }),
    );
  });

  it('steps the period back with the chevron', async () => {
    mockGetAll.mockResolvedValue([makeBudget({ id: 'b-1' })]);
    mockGetTrend.mockResolvedValue([]);
    await renderReport();
    await waitFor(() => expect(mockGetTrend).toHaveBeenCalledWith('b-1', YEAR));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Previous period' })); });
    await waitFor(() =>
      expect(mockGetTrend).toHaveBeenLastCalledWith('b-1', { startMonth: '2025-01', endMonth: '2025-12' }),
    );
  });

  it('shows a retryable error when loading the trend fails', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetTrend.mockRejectedValue(new Error('boom'));
    await renderReport();
    await waitFor(() => {
      expect(screen.getByText(/Failed to load report data/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Try Again/i })).toBeInTheDocument();
  });

  it('exports to PDF', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetTrend.mockResolvedValue([makePoint('2025-01', 1000, 800)]);
    await renderReport();
    const exportBtn = await screen.findByTitle('Export PDF');
    await act(async () => { fireEvent.click(exportBtn); });
    await waitFor(() => expect(mockExportToPdf).toHaveBeenCalled());
    const arg = mockExportToPdf.mock.calls[0][0];
    expect(arg.title).toBe('Budget Trend');
    expect(arg.tableData.headers).toContain('Month');
    expect(arg.tableData.rows[0][0]).toBe('localized:2025-01');
  });
});
