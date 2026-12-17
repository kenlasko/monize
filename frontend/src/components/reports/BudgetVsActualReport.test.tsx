import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@/test/render';
import { BudgetVsActualReport } from './BudgetVsActualReport';
import type { Budget, BudgetTrendPoint, CategoryTrendSeries } from '@/types/budget';

const mockGetAll = vi.fn();
const mockGetTrend = vi.fn();
const mockGetCategoryTrend = vi.fn();
const mockExportToPdf = vi.fn();

vi.mock('@/lib/budgets', () => ({
  budgetsApi: {
    getAll: (...args: any[]) => mockGetAll(...args),
    getTrend: (...args: any[]) => mockGetTrend(...args),
    getCategoryTrend: (...args: any[]) => mockGetCategoryTrend(...args),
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
vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({
    formatMonth: (monthKey: string) =>
      ({ '2025-01': 'Zulu month', '2025-02': 'Alpha month' })[monthKey as '2025-01' | '2025-02'] ??
      `localized:${monthKey}`,
  }),
}));
// A chart's month markers go through their own formatter, which localizes the
// month NAME; `formatMonth` above follows the date-format preference and is a
// table column's answer. The two mocks are deliberately distinguishable, so a
// surface reaching for the wrong one is visible here.
vi.mock('@/hooks/useChartMonthFormat', () => ({
  useChartMonthFormat: () => (monthKey: string) => `chartMonth:${monthKey}`,
}));

// The tag controls read the tag list on mount; the report is the unchanged one
// while no key is chosen.
vi.mock('@/lib/tags', () => ({
  tagsApi: { getAll: () => Promise.resolve([]) },
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

vi.mock('@/lib/pdf-export', () => ({
  exportToPdf: (...args: any[]) => mockExportToPdf(...args),
}));

vi.mock('@/components/budgets/BudgetCategoryTrend', () => ({
  BudgetCategoryTrend: ({ data }: { data: CategoryTrendSeries[] }) => (
    <div data-testid="cat-trend">categories={data.length}</div>
  ),
}));

vi.mock('@/components/reports/BudgetAnnualComparison', () => ({
  BudgetAnnualComparison: ({ budgetId, budgetName }: { budgetId: string; budgetName: string }) => (
    <div data-testid="annual-comparison">{`${budgetId}:${budgetName}`}</div>
  ),
}));

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  BarChart: ({ children }: any) => <div data-testid="bar-chart">{children}</div>,
  Bar: () => null,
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
      { active: true, payload: [{ dataKey: 'budgeted', name: 'Budgeted', color: 'var(--chart-primary)', value: 1000 }, { dataKey: 'actual', name: 'Actual', color: 'var(--chart-income)', value: 1100 }], label: '2025-01' },
      { active: true, payload: [{ value: 100 }], label: '2025-02' },
      { active: true, payload: [{ value: -50 }], label: '2025-03' },
      { active: false, payload: [], label: '' },
      { active: true, payload: null, label: 'no payload' },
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
    result = render(<BudgetVsActualReport />);
  });
  return result!;
}

describe('BudgetVsActualReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExportToPdf.mockResolvedValue(undefined);
  });

  it('renders loading skeleton', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetTrend.mockReturnValue(new Promise(() => {}));
    mockGetCategoryTrend.mockReturnValue(new Promise(() => {}));
    let container: HTMLElement;
    await act(async () => {
      const r = render(<BudgetVsActualReport />);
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
    mockGetCategoryTrend.mockResolvedValue([]);
    await renderReport();
    await waitFor(() => expect(mockGetTrend).toHaveBeenCalledWith('a', 6));
  });

  it('renders empty trend message in overview', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetTrend.mockResolvedValue([]);
    mockGetCategoryTrend.mockResolvedValue([]);
    await renderReport();
    await waitFor(() => {
      expect(screen.getByText(/No trend data available/i)).toBeInTheDocument();
    });
  });

  it('renders trend table with positive and negative variance rows', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetTrend.mockResolvedValue([
      makePoint('2025-01', 1000, 1100),
      makePoint('2025-02', 1000, 900),
    ]);
    mockGetCategoryTrend.mockResolvedValue([]);
    await renderReport();
    await waitFor(() => {
      expect(screen.getAllByText('Zulu month').length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText('Alpha month').length).toBeGreaterThan(0);
    expect(screen.queryByText('2025-01')).not.toBeInTheDocument();
    // Both month AXES (the bar chart and the variance line) render through the
    // chart formatter, while the table column above renders through the date
    // preference. Asserting only the axis COUNT is what let a change of
    // formatter pass unnoticed.
    const axes = screen.getAllByTestId('x-axis-monthKey');
    expect(axes).toHaveLength(2);
    for (const axis of axes) {
      expect(axis).toHaveTextContent('chartMonth:2025-02');
    }
    // The chart tooltips name their month the same way their ticks do.
    expect(screen.getAllByText('chartMonth:2025-01').length).toBeGreaterThan(0);
    const renderedMonths = Array.from(document.querySelectorAll('tbody tr')).map(
      (row) => row.querySelector('td')?.textContent,
    );
    // Localized labels sort in the opposite order. The table must still use
    // the structural key, so January remains before February.
    expect(renderedMonths).toEqual(['Zulu month', 'Alpha month']);
  });

  it('toggles to By Category view', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetTrend.mockResolvedValue([makePoint('2025-01', 1000, 800)]);
    mockGetCategoryTrend.mockResolvedValue([
      { categoryId: 'c1', categoryName: 'X', data: [] },
    ]);
    await renderReport();
    await waitFor(() => {
      expect(screen.getByText('By Category')).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.click(screen.getByText('By Category'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('cat-trend')).toBeInTheDocument();
    });
    // The annual table sits below the category trend, for the selected budget.
    expect(screen.getByTestId('annual-comparison')).toHaveTextContent(`${makeBudget().id}:${makeBudget().name}`);
    // Toggle back to overview
    await act(async () => {
      fireEvent.click(screen.getByText('Overview'));
    });
    expect(screen.queryByTestId('annual-comparison')).toBeNull();
  });

  it('switches budget and months selectors and refetches', async () => {
    mockGetAll.mockResolvedValue([
      makeBudget({ id: 'b-1' }),
      makeBudget({ id: 'b-2', isActive: false }),
    ]);
    mockGetTrend.mockResolvedValue([]);
    mockGetCategoryTrend.mockResolvedValue([]);
    await renderReport();
    // Re-query selects after each change: a re-render can replace the nodes.
    const selects = () => document.querySelectorAll('select');
    await act(async () => { fireEvent.change(selects()[0], { target: { value: 'b-2' } }); });
    await waitFor(() => expect(mockGetTrend).toHaveBeenCalledWith('b-2', 6));
    await act(async () => { fireEvent.change(selects()[1], { target: { value: '24' } }); });
    await waitFor(() => expect(mockGetTrend).toHaveBeenCalledWith('b-2', 24));
  });

  it('shows a retryable error when a fetch fails', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetTrend.mockRejectedValue(new Error('boom'));
    mockGetCategoryTrend.mockResolvedValue([]);
    await renderReport();
    await waitFor(() => {
      expect(screen.getByText(/Failed to load report data/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Try Again/i })).toBeInTheDocument();
  });

  it('marks a partial month in the table and the export, naming the rate (issue #2155)', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetTrend.mockResolvedValue([
      makePoint('2025-01', 1000, 1100),
      {
        ...makePoint('2025-02', 1000, 230),
        valuationComplete: false,
        missingRatePairs: ['JPY->CAD'],
      },
    ]);
    mockGetCategoryTrend.mockResolvedValue([]);
    await renderReport();

    const markers = await screen.findAllByTestId('partial-total');
    expect(markers).toHaveLength(1);
    expect(markers[0].closest('tr')).toHaveTextContent('Alpha month');
    expect(screen.getByTestId('budget-trend-partial-note')).toHaveTextContent(
      'No exchange rate for JPY->CAD: add one on the Currencies page.',
    );

    const exportBtn = await screen.findByTitle('Export PDF');
    await act(async () => { fireEvent.click(exportBtn); });
    await waitFor(() => expect(mockExportToPdf).toHaveBeenCalled());
    const [whole, partial] = mockExportToPdf.mock.calls[0][0].tableData.rows;
    expect(whole[2]).not.toContain('(partial)');
    expect(partial[2]).toContain('(partial)');
  });

  it('exports to PDF', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetTrend.mockResolvedValue([makePoint('2025-01', 1000, 1100)]);
    mockGetCategoryTrend.mockResolvedValue([]);
    await renderReport();
    const exportBtn = await screen.findByTitle('Export PDF');
    await act(async () => { fireEvent.click(exportBtn); });
    await waitFor(() => expect(mockExportToPdf).toHaveBeenCalled());
    expect(mockExportToPdf.mock.calls[0][0].title).toBe('Budget vs Actual');
    expect(mockExportToPdf.mock.calls[0][0].tableData.rows[0][0]).toBe('Zulu month');
  });
});
