import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@/test/render';
import type { PivotReconciliation } from '@/types/pivot';
import { CustomReportViewer } from './CustomReportViewer';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number, currency?: string) => `${currency} ${n.toFixed(2)}`,
      defaultCurrency: 'CAD',
    }),
  };
});
vi.mock('@/hooks/useDateFormat', () => ({ useDateFormat: () => ({ formatDate: (d: string) => `<${d}>` }) }));

const mockGetById = vi.fn();
const mockExecute = vi.fn();
vi.mock('@/lib/custom-reports', () => ({
  customReportsApi: {
    getById: (...args: unknown[]) => mockGetById(...args),
    execute: (...args: unknown[]) => mockExecute(...args),
    getAll: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock('@/lib/category-groups', () => ({ categoryGroupsApi: { getAll: vi.fn().mockResolvedValue([]) } }));
vi.mock('@/lib/investment-reports', () => ({ investmentReportsApi: { getAll: vi.fn().mockResolvedValue([]) } }));

const mockExportToCsv = vi.fn();
const mockExportCsvSections = vi.fn();
vi.mock('@/lib/csv-export', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/csv-export')>()),
  exportToCsv: (...args: unknown[]) => mockExportToCsv(...args),
  exportCsvSections: (...args: unknown[]) => mockExportCsvSections(...args),
}));
const mockExportToPdf = vi.fn();
vi.mock('@/lib/pdf-export', () => ({ exportToPdf: (...args: unknown[]) => mockExportToPdf(...args) }));

const axis = { field: 'TAG_KEY', tagKey: 'Bucket' };
const report = {
  id: 'rpt-1',
  name: 'Buckets',
  viewType: 'PIVOT_TABLE',
  timeframeType: 'LAST_12_MONTHS',
  groupBy: 'NONE',
  isFavourite: false,
  // A count, whose table is not money; the reconciliation still is.
  config: {
    metric: 'COUNT',
    direction: 'BOTH',
    includeTransfers: true,
    pivot: { rows: { field: 'MONTH' }, columns: axis, reconcileAccounts: true },
  },
  filters: {},
};

const figure = (value: number) => ({ value, count: 1 });
const EXAMPLE = {
  tagKey: 'Bucket',
  asOf: '2026-12-31',
  rateDate: '2026-12-31',
  accounts: [
    { id: 'a1', name: 'WS Joint Spending', figure: figure(3517.77) },
    { id: 'a2', name: 'WS Joint Savings', figure: figure(49491.51) },
    { id: 'a3', name: 'Tangerine Savings', figure: figure(28426.36) },
  ],
  accountsTotal: figure(81435.64),
  taggedTotal: figure(81435.64),
  unassigned: figure(0),
  missingCurrencies: [] as string[],
  provisionalCount: 0,
};

/** An account in a currency with no rate, which withholds every total. */
const withheld = { value: null, knownValue: 20, incomplete: true as const, count: 2 };
const NO_RATE = {
  ...EXAMPLE,
  // An end date still to come: the rate asked for is today's.
  asOf: '2027-12-31',
  rateDate: '2026-12-27',
  accounts: [EXAMPLE.accounts[0], { id: 'a4', name: 'Dollars', figure: { value: null, incomplete: true as const, count: 1 } }],
  accountsTotal: withheld,
  taggedTotal: withheld,
  unassigned: withheld,
  missingCurrencies: ['USD'],
};

function executeWith(reconciliation: PivotReconciliation | undefined, grandTotal: object | null = { value: 1, count: 1 }) {
  const headers = grandTotal ? [{ key: 'v', label: 'Vacation', depth: 0 }] : [];
  mockExecute.mockResolvedValue({
    reportId: 'rpt-1',
    name: 'Buckets',
    viewType: 'PIVOT_TABLE',
    groupBy: 'NONE',
    data: [],
    summary: { total: 1, knownTotal: 1, count: 1, average: 1 },
    currency: 'CAD',
    missingCurrencies: [],
    excludedCount: 0,
    timeframe: { label: 'Last 12 months', startDate: '2026-01-01', endDate: '2026-12-31' },
    pivot: {
      rows: { field: 'MONTH', overlapping: false, headers: grandTotal ? [{ key: 'm', label: 'Jan 2026', depth: 0 }] : [] },
      columns: { ...axis, overlapping: false, headers },
      cells: grandTotal ? { m: { v: grandTotal } } : {},
      rowTotals: grandTotal ? { m: grandTotal } : {},
      columnTotals: grandTotal ? { v: grandTotal } : {},
      grandTotal,
      percentOf: 'NONE',
      ...(reconciliation ? { reconciliation } : {}),
    },
  });
}

async function show() {
  await act(async () => {
    render(<CustomReportViewer reportId="rpt-1" />);
  });
}

const linesOf = (block: HTMLElement) =>
  Array.from(block.querySelectorAll('tbody tr')).map((row) => Array.from(row.children).map((cell) => cell.textContent));

async function exportAs(format: 'CSV' | 'PDF') {
  fireEvent.click(screen.getByRole('button', { name: /export/i }));
  await act(async () => {
    fireEvent.click(await screen.findByText(new RegExp(format)));
  });
}

describe('CustomReportViewer reconciliation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetById.mockResolvedValue(report);
  });

  it('lays out the worked example as money, with what it covers, and no warning at zero', async () => {
    executeWith(EXAMPLE);
    await show();
    const block = await screen.findByTestId('pivot-reconciliation');
    expect(within(block).getByText('All movements, all dates to <2026-12-31>')).toBeInTheDocument();
    expect(linesOf(block)).toEqual([
      ['WS Joint Spending', 'CAD 3517.77'],
      ['WS Joint Savings', 'CAD 49491.51'],
      ['Tangerine Savings', 'CAD 28426.36'],
      ['Accounts total', 'CAD 81435.64'],
      ['Tagged total (Bucket)', 'CAD 81435.64'],
      ['Unassigned', 'CAD 0.00'],
    ]);
    expect(within(block).getByText('CAD 0.00')).not.toHaveClass('text-amber-700');
    expect(within(block).queryByRole('note')).toBeNull();
  });

  it.each([50, -50])('marks and explains an unassigned %d', async (value) => {
    executeWith({ ...EXAMPLE, unassigned: figure(value) });
    await show();
    const block = await screen.findByTestId('pivot-reconciliation');
    expect(within(block).getByText(`CAD ${value.toFixed(2)}`)).toHaveClass('text-amber-700');
    expect(within(block).getByRole('note')).toHaveTextContent('no Bucket tag');
  });

  it('shows a withheld figure as unknown with its known part, and names the missing rate', async () => {
    executeWith(NO_RATE);
    await show();
    const block = await screen.findByTestId('pivot-reconciliation');
    const lines = linesOf(block);
    expect(lines[1][1]).not.toMatch(/\d/);
    expect(lines[4]).toEqual(['Unassigned', 'Unknown (CAD 20.00 known) (partial)']);
    expect(within(block).getByRole('note')).toHaveTextContent('no exchange rate from USD to CAD for <2026-12-27>');
  });

  it('wraps a withheld figure, which is a sentence, and never a complete one', async () => {
    executeWith(NO_RATE);
    await show();
    const block = await screen.findByTestId('pivot-reconciliation');
    expect(within(block).getByText('CAD 3517.77')).toHaveClass('whitespace-nowrap');
    for (const cell of within(block).getAllByText(/^Unknown/)) expect(cell).not.toHaveClass('whitespace-nowrap');
  });

  it.each([
    ['noAccount', 'names no account'],
    ['mixedGroup', 'combined with another condition by OR'],
    ['severalGroups', 'more than one filter group'],
    ['accountUnavailable', 'It was deleted, or another person shares it with you.'],
  ] as const)('says why nothing was computed: %s', async (notComputedReason, text) => {
    executeWith({ tagKey: 'Bucket', asOf: '2026-12-31', notComputedReason });
    await show();
    const block = await screen.findByTestId('pivot-reconciliation');
    expect(within(block).getByRole('note')).toHaveTextContent(text);
    expect(block.querySelector('table')).toBeNull();
  });

  it('stands under a period with no transaction, and is absent when not asked for', async () => {
    executeWith(EXAMPLE, null);
    await show();
    expect(await screen.findByTestId('pivot-reconciliation')).toBeInTheDocument();
    expect(screen.queryByTestId('pivot-table')).toBeNull();
  });

  it('marks balances that hold an estimated amount', async () => {
    executeWith({ ...EXAMPLE, provisionalCount: 1 });
    await show();
    const block = await screen.findByTestId('pivot-reconciliation');
    expect(within(block).getByTestId('provisional-data-notice')).toBeInTheDocument();
  });

  it('exports the block below the table, swapped or not', async () => {
    executeWith(EXAMPLE);
    await show();
    fireEvent.click(await screen.findByRole('button', { name: 'Swap rows and columns' }));
    await exportAs('CSV');
    await waitFor(() => expect(mockExportCsvSections).toHaveBeenCalledOnce());
    const [, [table, block]] = mockExportCsvSections.mock.calls[0];
    expect(table.headers[0]).toBe('Bucket / Month');
    expect(block).toMatchObject({
      title: 'Reconciliation',
      headers: ['All movements, all dates to <2026-12-31>', 'Amount'],
    });
    expect(block.rows[0]).toEqual(['WS Joint Spending', 3517.77]);
    expect(block.rows[5]).toEqual(['Unassigned', 0]);

    await exportAs('PDF');
    await waitFor(() => expect(mockExportToPdf).toHaveBeenCalledOnce());
    const [{ additionalTables }] = mockExportToPdf.mock.calls[0];
    expect(additionalTables).toHaveLength(1);
    expect(additionalTables[0].rows[5]).toEqual(['Unassigned', 'CAD 0.00']);
  });

  it('exports the notes that explain the figures', async () => {
    executeWith({ ...NO_RATE, provisionalCount: 1 });
    await show();
    const block = await screen.findByTestId('pivot-reconciliation');
    const notes = within(block).getAllByRole('note').map((note) => [note.textContent]);
    expect(notes).toHaveLength(2);

    await exportAs('CSV');
    await waitFor(() => expect(mockExportCsvSections).toHaveBeenCalledOnce());
    const [, [, section]] = mockExportCsvSections.mock.calls[0];
    expect(section.rows.slice(5)).toEqual([[], ...notes]);

    await exportAs('PDF');
    await waitFor(() => expect(mockExportToPdf).toHaveBeenCalledOnce());
    const [{ additionalTables }] = mockExportToPdf.mock.calls[0];
    expect(additionalTables[0].rows.slice(5)).toEqual(notes);
  });

  it('exports the block alone when the period has no transaction', async () => {
    executeWith({ ...EXAMPLE, unassigned: figure(50) }, null);
    await show();
    const block = await screen.findByTestId('pivot-reconciliation');
    const hint = within(block).getByRole('note').textContent;

    await exportAs('CSV');
    await waitFor(() => expect(mockExportCsvSections).toHaveBeenCalledOnce());
    const [filename, sections] = mockExportCsvSections.mock.calls[0];
    expect(filename).toBe('buckets');
    expect(sections).toHaveLength(1);
    expect(sections[0]).toMatchObject({
      title: 'Reconciliation',
      headers: ['All movements, all dates to <2026-12-31>', 'Amount'],
    });
    expect(sections[0].rows.slice(5)).toEqual([['Unassigned', 50], [], [hint]]);

    await exportAs('PDF');
    await waitFor(() => expect(mockExportToPdf).toHaveBeenCalledOnce());
    const [pdf] = mockExportToPdf.mock.calls[0];
    expect(pdf).toMatchObject({ title: 'Buckets', filename: 'buckets' });
    expect(pdf.tableData).toBeUndefined();
    expect(pdf.additionalTables[0].rows.slice(5)).toEqual([['Unassigned', 'CAD 50.00'], [hint]]);
  });

  it('offers one export beside a table, and none with neither table nor block', async () => {
    executeWith(EXAMPLE);
    await show();
    await screen.findByTestId('pivot-table');
    expect(screen.getAllByRole('button', { name: /export/i })).toHaveLength(1);
    cleanup();

    executeWith(undefined, null);
    await show();
    expect(screen.queryByRole('button', { name: /export/i })).toBeNull();
  });

  it('exports the table alone when there is no block', async () => {
    executeWith(undefined);
    await show();
    await screen.findByTestId('pivot-table');
    expect(screen.queryByTestId('pivot-reconciliation')).toBeNull();
    await exportAs('CSV');
    await waitFor(() => expect(mockExportToCsv).toHaveBeenCalledOnce());
    expect(mockExportCsvSections).not.toHaveBeenCalled();
  });
});
