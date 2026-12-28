import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent, within } from '@/test/render';
import { CustomReportViewer } from './CustomReportViewer';

const mockPush = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number) => `€${n.toFixed(2)}`,
      defaultCurrency: 'EUR',
    }),
  };
});
vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ formatDate: (d: string) => d }),
}));

const mockGetById = vi.fn();
const mockExecute = vi.fn();
vi.mock('@/lib/custom-reports', () => ({
  customReportsApi: {
    getById: (...args: unknown[]) => mockGetById(...args),
    execute: (...args: unknown[]) => mockExecute(...args),
    getAll: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock('@/lib/category-groups', () => ({
  categoryGroupsApi: { getAll: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/lib/investment-reports', () => ({
  investmentReportsApi: { getAll: vi.fn().mockResolvedValue([]) },
}));

const C_TRANSPORT = '22222222-2222-4222-8222-111111111111';
const C_FUEL = '22222222-2222-4222-8222-222222222222';
const T_A = '44444444-4444-4444-8444-111111111111';

const report = {
  id: 'rpt-1',
  name: 'Trips',
  viewType: 'PIVOT_TABLE',
  timeframeType: 'LAST_12_MONTHS',
  groupBy: 'NONE',
  isFavourite: false,
  config: {
    metric: 'TOTAL_AMOUNT',
    direction: 'BOTH',
    includeTransfers: false,
    pivot: { rows: { field: 'CATEGORY' }, columns: { field: 'TAG_KEY', tagKey: 'Project' } },
  },
  filters: {},
};

const pivot = {
  rows: {
    field: 'CATEGORY',
    overlapping: false,
    headers: [
      { key: `tree:${C_TRANSPORT}`, label: 'Transport', depth: 0, subtotal: true, drill: { categoryId: C_TRANSPORT } },
      { key: C_FUEL, label: 'Fuel', depth: 1, drill: { categoryId: C_FUEL } },
    ],
  },
  columns: {
    field: 'TAG_KEY',
    tagKey: 'Project',
    overlapping: true,
    headers: [
      { key: 'value:trip a', label: 'Trip A', depth: 0, drill: { tagIds: [T_A], tagNames: ['Project:Trip A'] } },
      { key: 'none', label: 'No value', depth: 0, special: 'noValue' },
    ],
  },
  cells: {
    [`tree:${C_TRANSPORT}`]: { 'value:trip a': { value: -120, count: 2 }, none: { value: -5, count: 1 } },
    [C_FUEL]: { 'value:trip a': { value: -100, count: 1 } },
  },
  rowTotals: {
    [`tree:${C_TRANSPORT}`]: { value: -125, count: 3 },
    [C_FUEL]: { value: -100, count: 1 },
  },
  columnTotals: { 'value:trip a': { value: -120, count: 2 }, none: { value: null, knownValue: -5, incomplete: true, count: 1 } },
  grandTotal: { value: -125, count: 3 },
  percentOf: 'NONE',
};

describe('CustomReportViewer pivot table', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetById.mockResolvedValue(report);
    mockExecute.mockResolvedValue({
      reportId: 'rpt-1',
      name: 'Trips',
      viewType: 'PIVOT_TABLE',
      groupBy: 'NONE',
      data: [],
      summary: { total: -125, knownTotal: -125, count: 3, average: -41.67 },
      currency: 'EUR',
      missingCurrencies: [],
      excludedCount: 0,
      timeframe: { label: 'Last 12 months', startDate: '2026-01-01', endDate: '2026-12-31' },
      pivot,
    });
  });

  it('lays the rows and columns out with their totals, the key naming its no-value column', async () => {
    await act(async () => {
      render(<CustomReportViewer reportId="rpt-1" />);
    });
    const table = await screen.findByTestId('pivot-table');
    expect(within(table).getByText('Category / Project')).toBeInTheDocument();
    expect(within(table).getByText('Trip A')).toBeInTheDocument();
    expect(within(table).getByText('No Project')).toBeInTheDocument();
    expect(within(table).getAllByText('€-120.00').length).toBeGreaterThan(0);
    expect(within(table).getByText('Unknown (€-5.00 known) (partial)')).toBeInTheDocument();
    expect(screen.getByTestId('pivot-overlap-note')).toBeInTheDocument();
  });

  it('opens the register filtered by both headers of a clicked cell', async () => {
    await act(async () => {
      render(<CustomReportViewer reportId="rpt-1" />);
    });
    const cell = await screen.findByRole('button', { name: 'Show the transactions in Fuel, Trip A: €-100.00' });
    fireEvent.click(cell);
    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    const params = new URLSearchParams(String(mockPush.mock.calls[0][0]).split('?')[1]);
    expect(params.get('categoryIds')).toBe(C_FUEL);
    expect(params.get('tagIds')).toBe(T_A);
    expect(params.get('startDate')).toBe('2026-01-01');
  });

  it('does not link a figure whose header the register cannot narrow to', async () => {
    await act(async () => {
      render(<CustomReportViewer reportId="rpt-1" />);
    });
    await screen.findByTestId('pivot-table');
    // The no-value column and its cells are text, not links to a register
    // that would list more than they hold; the row totals still link.
    expect(screen.queryByRole('button', { name: /No Project/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show the transactions in Transport: €-125.00' })).toBeInTheDocument();
  });

  it('folds a subtotal and swaps rows and columns', async () => {
    await act(async () => {
      render(<CustomReportViewer reportId="rpt-1" />);
    });
    await screen.findByTestId('pivot-table');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Transport' }));
    expect(screen.queryByText('Fuel')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Expand Transport' }));
    expect(screen.getByText('Fuel')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Swap rows and columns' }));
    expect(screen.getByText('Project / Category')).toBeInTheDocument();
  });

  it('keeps the headers, the row names and the closing line in view as the table scrolls', async () => {
    await act(async () => {
      render(<CustomReportViewer reportId="rpt-1" />);
    });
    const table = await screen.findByTestId('pivot-table');
    expect(screen.getByTestId('pivot-scroll')).toHaveClass('overflow-auto', 'max-h-[75dvh]');
    // Each pinned cell paints its own background, or the rows show through it.
    for (const cell of table.querySelectorAll('thead th')) {
      expect(cell).toHaveClass('sticky', '-top-px', 'bg-white');
    }
    for (const cell of table.querySelectorAll('tbody th')) expect(cell).toHaveClass('sticky', '-left-px');
    for (const cell of table.querySelectorAll('tfoot th, tfoot td')) {
      expect(cell).toHaveClass('sticky', '-bottom-px', 'bg-gray-50');
    }
  });

  describe('by Income and expenses', () => {
    const drill = (types: string[], ids: string[]) => ({ categoryTypes: types, heldCategoryIds: ids });
    const figures = (income: number, expense: number, net: number) => ({
      income: { value: income, count: 1 },
      expense: { value: expense, count: 1 },
      [`expense/${C_FUEL}`]: { value: expense, count: 1 },
      net: { value: net, count: 2 },
      transfer: { value: -400, count: 1 },
    });

    beforeEach(() => {
      const month = { key: '2026-01', label: 'Jan 2026', depth: 0, drill: { startDate: '2026-01-01', endDate: '2026-01-31' } };
      const rowTotals = figures(3000, 1500, 1500);
      mockExecute.mockResolvedValue({
        reportId: 'rpt-1',
        name: 'Trips',
        viewType: 'PIVOT_TABLE',
        groupBy: 'NONE',
        data: [],
        summary: { total: 1100, knownTotal: 1100, count: 3, average: 366.67 },
        currency: 'EUR',
        missingCurrencies: [],
        excludedCount: 0,
        timeframe: { label: 'Last 12 months', startDate: '2026-01-01', endDate: '2026-12-31' },
        pivot: {
          rows: {
            field: 'INCOME_EXPENSE',
            overlapping: false,
            headers: [
              { key: 'income', label: 'Income', depth: 0, subtotal: true, special: 'income', drill: drill(['income'], [C_TRANSPORT]) },
              { key: 'expense', label: 'Expenses', depth: 0, subtotal: true, special: 'expense', drill: drill(['expense'], [C_FUEL]) },
              { key: `expense/${C_FUEL}`, label: 'Fuel', depth: 1, drill: { categoryId: C_FUEL } },
              { key: 'net', label: 'Net income', depth: 0, special: 'netIncome', drill: drill(['income', 'expense'], [C_TRANSPORT, C_FUEL]) },
              { key: 'transfer', label: 'Transfers', depth: 0, subtotal: true, special: 'transfers', drill: { categoryTypes: ['transfer'] } },
            ],
            total: { key: 'total', label: 'Overall total', depth: 0, special: 'overallTotal', drill: {} },
          },
          columns: { field: 'MONTH', overlapping: false, headers: [month] },
          cells: Object.fromEntries(Object.entries(rowTotals).map(([key, figure]) => [key, { '2026-01': figure }])),
          rowTotals,
          columnTotals: { '2026-01': { value: 1100, count: 3 } },
          grandTotal: { value: 1100, count: 3 },
          percentOf: 'NONE',
        },
      });
    });

    it('reads as an income statement: Income, Expenses, Net income, Transfers, Overall total', async () => {
      await act(async () => {
        render(<CustomReportViewer reportId="rpt-1" />);
      });
      const table = await screen.findByTestId('pivot-table');
      expect(within(table).getByText('Income and expenses / Month')).toBeInTheDocument();
      const lines = Array.from(table.querySelectorAll('tbody tr, tfoot tr')).map((row) => [
        // The name without the fold arrow beside it.
        row.querySelector('th')?.textContent?.replace(/^[▸▾]/, ''),
        row.querySelector('td')?.textContent,
      ]);
      expect(lines).toEqual([
        ['Income', '€3000.00'],
        ['Expenses', '€1500.00'],
        ['Fuel', '€1500.00'],
        ['Net income', '€1500.00'],
        ['Transfers', '€-400.00'],
        ['Overall total', '€1100.00'],
      ]);

      fireEvent.click(screen.getByRole('button', { name: 'Collapse Expenses' }));
      expect(within(table).queryByText('Fuel')).toBeNull();
      expect(within(table).getByText('Net income')).toBeInTheDocument();
    });

    it("opens a section as its type, and names the closing line in the total's link", async () => {
      await act(async () => {
        render(<CustomReportViewer reportId="rpt-1" />);
      });
      fireEvent.click(await screen.findByRole('button', { name: 'Show the transactions in Net income, Jan 2026: €1500.00' }));
      const params = new URLSearchParams(String(mockPush.mock.calls[0][0]).split('?')[1]);
      expect(params.get('categoryIds')).toBe('income,expense');
      expect(params.get('endDate')).toBe('2026-01-31');
      expect(
        screen.getByRole('button', { name: 'Show the transactions in Overall total, Jan 2026: €1100.00' }),
      ).toBeInTheDocument();
    });

    describe('with realized gains', () => {
      const result = async (realized: Record<string, unknown>, figures: Record<string, unknown> = {}) => {
        const base = await mockExecute();
        const month = base.pivot.columns.headers[0];
        const totals: Record<string, unknown> = {
          net: { value: 1000, count: 3 },
          gains: { value: 500, count: 1 },
          losses: { value: -100, count: 1 },
          ...figures,
        };
        const line = (key: string, special: string, drill?: object) => ({ key, label: key, depth: 0, special, ...(drill && { drill }) });
        return {
          ...base,
          summary: { total: 1400, knownTotal: 1400, count: 5, average: 280 },
          pivot: {
            ...base.pivot,
            rows: {
              field: 'INCOME_EXPENSE',
              overlapping: false,
              headers: [
                line('net', 'operatingResult', drill(['income', 'expense'], [C_FUEL])),
                line('gains', 'realizedGains'),
                line('losses', 'realizedLosses'),
              ],
              total: line('total', 'overallResult'),
            },
            cells: Object.fromEntries(Object.entries(totals).map(([key, figure]) => [key, { [month.key]: figure }])),
            rowTotals: totals,
            columnTotals: { [month.key]: { value: 1400, count: 5 } },
            grandTotal: { value: 1400, count: 5 },
            realized: { leftOut: [], unknownCount: 0, unknownSecurities: [], missingRatePairs: [], ...realized },
          },
        };
      };
      const show = async (response: unknown) => {
        mockExecute.mockResolvedValue(response);
        await act(async () => {
          render(<CustomReportViewer reportId="rpt-1" />);
        });
        return screen.findByTestId('pivot-table');
      };

      it('names the lines and the headline, links only the operating result, and says a fee is in both', async () => {
        const table = await show(await result({}));
        expect(Array.from(table.querySelectorAll('tbody th, tfoot th')).map((th) => th.textContent)).toEqual([
          'Operating result',
          'Realized capital gains',
          'Realized capital losses',
          'Overall result',
        ]);
        expect(screen.getByTestId('report-measure')).toHaveTextContent('Overall result');
        expect(within(table).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
          'Show the transactions in Operating result, Jan 2026: €1000.00',
          'Show the transactions in Operating result: €1000.00',
        ]);
        expect(screen.getByTestId('investment-gain-note')).toBeInTheDocument();
        expect(screen.queryByTestId('realized-gaps-note')).toBeNull();
      });

      it('marks the gains a sale has no known figure for, and says what is missing', async () => {
        const table = await show({
          ...(await result(
            { unknownCount: 1, unknownSecurities: ['ACME'], missingRatePairs: ['USD->EUR'] },
            { gains: { value: null, knownValue: 500, incomplete: true, count: 1 } },
          )),
          summary: { total: null, knownTotal: 1400, count: 5, average: null },
        });
        expect(within(table).getAllByText('Unknown (€500.00 known) (partial)').length).toBeGreaterThan(0);
        const note = screen.getByTestId('realized-gaps-note');
        expect(note).toHaveTextContent('Securities: ACME.');
        expect(note).toHaveTextContent('USD->EUR');
        expect(within(note).getByRole('link')).toHaveAttribute('href', '/reports/realized-gains');
      });

      it('says why the gains are left out, with no note about figures that are not there', async () => {
        await show(await result({ leftOut: ['filter', 'axis'] }));
        expect(screen.getByTestId('realized-left-out-filter')).toBeInTheDocument();
        expect(screen.getByTestId('realized-left-out-axis')).toBeInTheDocument();
        expect(screen.queryByTestId('investment-gain-note')).toBeNull();
        expect(screen.getByTestId('report-measure')).not.toHaveTextContent('Overall result');
      });
    });
  });
});
