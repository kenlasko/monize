import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@/test/render';
import { CategoryPerformanceReport } from './CategoryPerformanceReport';
import type { Budget, CategoryTrendSeries } from '@/types/budget';

const mockGetAll = vi.fn();
const mockGetCategoryTrend = vi.fn();
const mockExportToPdf = vi.fn();

// A fixed day, so the period selector's months are known: 1Y is Dec 2025 to
// Nov 2026.
vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => '2026-11-28' }));

const YEAR = { startMonth: '2025-12', endMonth: '2026-11' };

vi.mock('@/lib/budgets', () => ({
  budgetsApi: {
    getAll: (...args: any[]) => mockGetAll(...args),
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
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}));

vi.mock('@/lib/pdf-export', () => ({
  exportToPdf: (...args: any[]) => mockExportToPdf(...args),
}));

const makeBudget = (overrides: Partial<Budget> = {}): Budget =>
  ({
    id: 'b-1',
    name: 'Default Budget',
    isActive: true,
    ...overrides,
  } as Budget);

const makeSeries = (
  id: string,
  name: string,
  points: { budgeted: number; actual: number }[],
): CategoryTrendSeries => ({
  categoryId: id,
  categoryName: name,
  data: points.map((p, idx) => ({
    monthKey: `2025-0${idx + 1}`,
    budgeted: p.budgeted,
    actual: p.actual,
    variance: p.actual - p.budgeted,
    percentUsed: p.budgeted > 0 ? (p.actual / p.budgeted) * 100 : 0,
  })) as any,
});

async function renderReport() {
  let result: ReturnType<typeof render>;
  await act(async () => {
    result = render(<CategoryPerformanceReport />);
  });
  return result!;
}

describe('CategoryPerformanceReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExportToPdf.mockResolvedValue(undefined);
  });

  it('shows loading state while category trend is fetching', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetCategoryTrend.mockReturnValue(new Promise(() => {}));
    let container: HTMLElement;
    await act(async () => {
      const r = render(<CategoryPerformanceReport />);
      container = r.container;
    });
    expect(container!.querySelector('.animate-pulse')).toBeTruthy();
  });

  it('renders empty-budget state when no budgets exist', async () => {
    mockGetAll.mockResolvedValue([]);
    await renderReport();
    await waitFor(() => {
      expect(
        screen.getByText(/No budgets found/i),
      ).toBeInTheDocument();
    });
  });

  it('falls back to first budget when no active budget', async () => {
    mockGetAll.mockResolvedValue([
      makeBudget({ id: 'b-x', name: 'First', isActive: false }),
      makeBudget({ id: 'b-y', name: 'Second', isActive: false }),
    ]);
    mockGetCategoryTrend.mockResolvedValue([]);
    await renderReport();
    await waitFor(() => {
      expect(mockGetCategoryTrend).toHaveBeenCalledWith('b-x', YEAR);
    });
  });

  it('renders empty table state when no category data', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetCategoryTrend.mockResolvedValue([]);
    await renderReport();
    await waitFor(() => {
      expect(screen.getByText(/No category data available/i)).toBeInTheDocument();
    });
  });

  it('renders category rows with computed metrics covering under/on/over status and trend variants', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetCategoryTrend.mockResolvedValue([
      // Under budget, falling trend (Down)
      makeSeries('c-under', 'Groceries', [
        { budgeted: 100, actual: 90 },
        { budgeted: 100, actual: 80 },
        { budgeted: 100, actual: 80 },
        { budgeted: 100, actual: 50 },
        { budgeted: 100, actual: 40 },
        { budgeted: 100, actual: 30 },
      ]),
      // Over budget, rising trend (Up)
      makeSeries('c-over', 'Dining', [
        { budgeted: 100, actual: 80 },
        { budgeted: 100, actual: 90 },
        { budgeted: 100, actual: 95 },
        { budgeted: 100, actual: 130 },
        { budgeted: 100, actual: 140 },
        { budgeted: 100, actual: 150 },
      ]),
      // On track flat
      makeSeries('c-on', 'Utilities', [
        { budgeted: 100, actual: 90 },
        { budgeted: 100, actual: 92 },
        { budgeted: 100, actual: 95 },
        { budgeted: 100, actual: 90 },
        { budgeted: 100, actual: 92 },
        { budgeted: 100, actual: 95 },
      ]),
      // Zero budget edge case (avgPercent = 0, earlier avg = 0)
      makeSeries('c-zero', 'Misc', [
        { budgeted: 0, actual: 0 },
        { budgeted: 0, actual: 0 },
      ]),
      // Single-point series (length < 2 -> trend '--')
      makeSeries('c-single', 'Solo', [{ budgeted: 100, actual: 110 }]),
    ]);
    await renderReport();
    await waitFor(() => {
      expect(screen.getByText('Groceries')).toBeInTheDocument();
    });
    expect(screen.getByText('Dining')).toBeInTheDocument();
    expect(screen.getByText('Utilities')).toBeInTheDocument();
    expect(screen.getByText('Misc')).toBeInTheDocument();
    expect(screen.getByText('Solo')).toBeInTheDocument();
    expect(screen.getAllByText('Under Budget').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Over Budget/i).length).toBeGreaterThan(0);
    expect(screen.getByText('On Track')).toBeInTheDocument();
  });

  it.each([
    [-20, 10, 'Up'],
    [-20, -40, 'Down'],
    [-20, -18, 'Flat'],
  ] as const)('shows the trend from %s to %s on screen and in the PDF', async (before, after, direction) => {
    const months = [before, before, before, after, after, after];
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetCategoryTrend.mockResolvedValue([
      makeSeries('food', 'Groceries', months.map(actual => ({ budgeted: 100, actual }))),
    ]);
    await renderReport();

    const row = screen.getByRole('row', { name: /Groceries/ });
    expect(within(row).getByText(direction)).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Export PDF'));
    await waitFor(() => expect(mockExportToPdf).toHaveBeenCalled());
    const { headers, rows } = mockExportToPdf.mock.calls[0][0].tableData;
    expect(rows[0][headers.indexOf('Trend')]).toBe(direction);
  });

  it('toggles sort direction and switches sort field', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetCategoryTrend.mockResolvedValue([
      makeSeries('a', 'Apples', [{ budgeted: 100, actual: 50 }]),
      makeSeries('b', 'Bananas', [{ budgeted: 100, actual: 200 }]),
    ]);
    await renderReport();
    await waitFor(() => {
      expect(screen.getByText('Apples')).toBeInTheDocument();
    });
    // Every column label now names TWO controls -- the phone sort strip and the
    // column header row, both built from one column record -- so a header is
    // addressed by POSITION rather than by text. jsdom applies no media
    // queries, so both rows are present; the desktop one is identified by the
    // class that displays it, not by its index among the header rows, so
    // reordering or removing a header row fails here rather than silently
    // exercising the other one.
    const columnHeaderRow = document.querySelector('thead tr.sm\\:table-row')!;
    expect(columnHeaderRow).not.toBeNull();
    const columnHeaderTh = (index: number) =>
      columnHeaderRow.querySelectorAll('th')[index] as HTMLElement;
    // Default sort is avgPercent desc. Click name to switch field, which resets direction to asc.
    const nameTh = columnHeaderTh(0);
    await act(async () => { fireEvent.click(nameTh); });
    // After switching to name, direction is asc (↑)
    await waitFor(() => {
      expect(nameTh.textContent).toContain('↑');
    });
    // Toggle to desc on the same field
    await act(async () => { fireEvent.click(nameTh); });
    await waitFor(() => {
      expect(nameTh.textContent).toContain('↓');
    });
    // Switch to variance (resets to asc)
    await act(async () => { fireEvent.click(columnHeaderTh(4)); });
    // Switch to avgPercent (% Used)
    const pctTh = columnHeaderTh(3);
    await act(async () => { fireEvent.click(pctTh); });
    await waitFor(() => {
      expect(pctTh.textContent).toContain('↑');
    });
  });

  it('switches budget and period and refetches the months the period covers', async () => {
    mockGetAll.mockResolvedValue([
      makeBudget({ id: 'b-1', name: 'A', isActive: true }),
      makeBudget({ id: 'b-2', name: 'B', isActive: false }),
    ]);
    mockGetCategoryTrend.mockResolvedValue([]);
    await renderReport();
    await waitFor(() => {
      expect(mockGetCategoryTrend).toHaveBeenCalledWith('b-1', YEAR);
    });
    await act(async () => {
      fireEvent.change(document.querySelectorAll('select')[0], { target: { value: 'b-2' } });
    });
    await waitFor(() => {
      expect(mockGetCategoryTrend).toHaveBeenCalledWith('b-2', YEAR);
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '3M' })); });
    await waitFor(() => {
      expect(mockGetCategoryTrend).toHaveBeenLastCalledWith('b-2', { startMonth: '2026-09', endMonth: '2026-11' });
    });
    // Three months step back by one month.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Previous period' })); });
    await waitFor(() => {
      expect(mockGetCategoryTrend).toHaveBeenLastCalledWith('b-2', { startMonth: '2026-08', endMonth: '2026-10' });
    });
  });

  it('handles budget load failure gracefully', async () => {
    mockGetAll.mockRejectedValue(new Error('boom'));
    await renderReport();
    await waitFor(() => {
      expect(screen.getByText(/No budgets found/i)).toBeInTheDocument();
    });
  });

  it('handles category trend load failure gracefully', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetCategoryTrend.mockRejectedValueOnce(new Error('nope'));
    await renderReport();
    await waitFor(() => {
      expect(screen.getByText(/Failed to load report data/)).toBeInTheDocument();
    });
  });

  it('marks an average holding a partial month, on screen and in the export (issue #2155)', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    const partial = makeSeries('a', 'Apples', [
      { budgeted: 100, actual: 110 },
      { budgeted: 100, actual: 120 },
    ]);
    partial.data[1] = {
      ...partial.data[1],
      valuationComplete: false,
      missingRatePairs: ['JPY->CAD'],
    };
    mockGetCategoryTrend.mockResolvedValue([
      partial,
      makeSeries('b', 'Bananas', [{ budgeted: 50, actual: 40 }]),
    ]);
    await renderReport();

    const markers = await screen.findAllByTestId('partial-total');
    expect(markers).toHaveLength(1);
    expect(markers[0].closest('tr')).toHaveTextContent('Apples');
    expect(screen.getByTestId('budget-trend-partial-note')).toHaveTextContent(
      'No exchange rate for JPY->CAD: add one on the Currencies page.',
    );

    const exportBtn = await screen.findByTitle('Export PDF');
    await act(async () => { fireEvent.click(exportBtn); });
    await waitFor(() => expect(mockExportToPdf).toHaveBeenCalled());
    const { headers, rows } = mockExportToPdf.mock.calls[0][0].tableData;
    const actual = headers.indexOf('Avg Actual');
    const byName = (name: string) => rows.find((row: string[]) => row.includes(name));
    expect(byName('Apples')[actual]).toContain('(partial)');
    expect(byName('Bananas')[actual]).not.toContain('(partial)');
  });

  it('exports to PDF when export button clicked', async () => {
    mockGetAll.mockResolvedValue([makeBudget()]);
    mockGetCategoryTrend.mockResolvedValue([
      makeSeries('a', 'Apples', [
        { budgeted: 100, actual: 110 },
        { budgeted: 100, actual: 120 },
      ]),
    ]);
    await renderReport();
    const exportBtn = await screen.findByTitle('Export PDF');
    await act(async () => { fireEvent.click(exportBtn); });
    await waitFor(() => {
      expect(mockExportToPdf).toHaveBeenCalled();
    });
    const arg = mockExportToPdf.mock.calls[0][0];
    expect(arg.title).toBe('Category Performance');
    expect(arg.tableData.headers).toContain('Category');
  });
});
