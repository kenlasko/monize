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
});
