import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@/test/render';
import { BudgetAnnualComparison } from './BudgetAnnualComparison';
import type { AnnualReportCell, AnnualReportRow, BudgetAnnualReport } from '@/types/budget';

vi.mock('@/hooks/useFinancialToday', () => ({
  useFinancialToday: () => '2027-03-10',
}));

const getAnnualReport = vi.fn();
vi.mock('@/lib/budgets', () => ({
  budgetsApi: {
    getAnnualReport: (...args: unknown[]) => getAnnualReport(...args),
  },
}));

const exportToPdf = vi.fn();
vi.mock('@/lib/pdf-export', () => ({
  exportToPdf: (...args: unknown[]) => exportToPdf(...args),
}));

const exportCsvSections = vi.fn();
vi.mock('@/lib/csv-export', () => ({
  exportCsvSections: (...args: unknown[]) => exportCsvSections(...args),
}));

const cell = (budgeted: number, actual: number | null, knownActual = actual ?? 0): AnnualReportCell => ({
  budgeted,
  actual,
  knownActual,
  variance: actual === null ? null : actual - budgeted,
  ...(actual === null ? { missingRatePairs: ['JPY->EUR'] } : {}),
});

const twelve = (budgeted: number, actual: number | null) =>
  Array.from({ length: 12 }, () => cell(budgeted, actual));

const line = (over: Partial<AnnualReportRow>): AnnualReportRow => ({
  key: 'k',
  kind: 'line',
  budgetCategoryId: 'bc',
  categoryId: 'c',
  name: 'Line',
  months: twelve(0, 0),
  total: cell(0, 0),
  ytd: null,
  children: [],
  ...over,
});

function makeReport(year: number, over: Partial<BudgetAnnualReport> = {}): BudgetAnnualReport {
  const rent = line({
    key: 'rent',
    categoryId: 'rent',
    name: 'Rent',
    months: [cell(1000, 1100), ...twelve(1000, 1000).slice(1)],
    total: cell(12000, 12100),
    ytd: cell(3000, 3100),
  });
  const housing = line({
    key: 'group:housing',
    kind: 'group',
    budgetCategoryId: null,
    categoryId: 'housing',
    name: 'Housing',
    months: rent.months,
    total: rent.total,
    ytd: rent.ytd,
    children: [rent],
  });
  return {
    budgetId: 'b1',
    year,
    currencyCode: 'EUR',
    months: Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`),
    ytdThrough: `${year}-03`,
    income: {
      rows: [line({ key: 'pension', categoryId: 'pension', name: 'Pension', months: twelve(2000, 2000), total: cell(24000, 24000), ytd: cell(6000, 6000) })],
      months: twelve(2000, 2000),
      total: cell(24000, 24000),
      ytd: cell(6000, 6000),
    },
    expense: { rows: [housing], months: rent.months, total: rent.total, ytd: rent.ytd },
    net: { months: twelve(1000, 900), total: cell(12000, 11900), ytd: cell(3000, 2900) },
    valuationComplete: true,
    missingRatePairs: [],
    ...over,
  };
}

async function renderComparison() {
  await act(async () => {
    render(<BudgetAnnualComparison budgetId="b1" budgetName="Household" />);
  });
}

const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

describe('BudgetAnnualComparison', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAnnualReport.mockImplementation((_id: string, year: number) => Promise.resolve(makeReport(year)));
  });

  it('shows the year of each section with its subtotals and the net, and steps between years', async () => {
    await renderComparison();
    expect(getAnnualReport).toHaveBeenCalledWith('b1', 2027);
    expect(screen.getByText('Annual Budget vs Actual')).toBeInTheDocument();
    expect(rowOf('Total income')).toBeInTheDocument();
    expect(rowOf('Total expenses')).toBeInTheDocument();
    expect(rowOf('Net cash flow')).toBeInTheDocument();
    // Rent spent 100 over its January plan: a bad variance on an expense.
    const rentCells = within(rowOf('Rent')).getAllByRole('cell');
    expect(rentCells[3].textContent).toMatch(/^\+/);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Previous year' }));
    });
    expect(getAnnualReport).toHaveBeenLastCalledWith('b1', 2026);
    expect(screen.getByText('2026')).toBeInTheDocument();
  });

  it('collapses a parent category to its subtotal and expands it again', async () => {
    await renderComparison();
    expect(screen.getByText('Rent')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Hide the subcategories of Housing' }));
    });
    expect(screen.queryByText('Rent')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Expand All' }));
    });
    expect(screen.getByText('Rent')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Collapse All' }));
    });
    expect(screen.queryByText('Rent')).toBeNull();
  });

  it('opens the transactions behind an actual for its month', async () => {
    await renderComparison();
    const link = within(rowOf('Rent')).getByRole('link', { name: 'Transactions of Rent, January 2027' });
    expect(link).toHaveAttribute(
      'href',
      '/transactions?categoryIds=rent&accountStatus=all&startDate=2027-01-01&endDate=2027-01-31',
    );
  });

  it('adds the year to date columns on request', async () => {
    await renderComparison();
    expect(screen.queryByText('YTD')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Year to date' }));
    });
    expect(screen.getByText('YTD')).toBeInTheDocument();
  });

  it('marks an unknown actual as partial and withholds its variance', async () => {
    getAnnualReport.mockResolvedValue(
      makeReport(2027, {
        net: { months: twelve(1000, null), total: cell(12000, null), ytd: cell(3000, null) },
        valuationComplete: false,
        missingRatePairs: ['JPY->EUR'],
      }),
    );
    await renderComparison();
    expect(within(rowOf('Net cash flow')).getAllByTestId('unknown-amount').length).toBeGreaterThan(0);
    expect(screen.getByTestId('budget-trend-partial-note')).toHaveTextContent('JPY->EUR');
  });

  it('exports the table to CSV and to a landscape PDF', async () => {
    await renderComparison();
    const exportButton = screen.getByRole('button', { name: 'Export' });
    await act(async () => {
      fireEvent.click(exportButton);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'CSV' }));
    });
    expect(exportCsvSections).toHaveBeenCalledWith('budget-annual-2027', expect.any(Array));
    const [, sections] = exportCsvSections.mock.calls[0];
    expect(sections.map((s: { title: string }) => s.title)).toEqual(['Income', 'Expenses', 'Net cash flow']);

    await act(async () => {
      fireEvent.click(exportButton);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'PDF' }));
    });
    expect(exportToPdf).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Annual Budget vs Actual 2027',
        subtitle: 'Household',
        orientation: 'landscape',
        filename: 'budget-annual-2027',
      }),
    );
  });
});
