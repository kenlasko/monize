import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@/test/render';
import { RollingForecastReport } from './RollingForecastReport';
import {
  figures,
  forecastFixture,
  realizedFixture,
  transfersFixture,
  unknownCell,
} from '@/test/annual-forecast-fixture';
import type { AnnualForecast, AnnualForecastParams } from '@/types/annual-forecast';

vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => '2027-05-10' }));

const push = vi.fn();
vi.mock('@/hooks/useReportRouter', () => ({ useReportRouter: () => ({ push }) }));

const getAll = vi.fn();
vi.mock('@/lib/budgets', () => ({ budgetsApi: { getAll: () => getAll() } }));

const getAnnualForecast = vi.fn();
vi.mock('@/lib/built-in-reports', () => ({
  builtInReportsApi: { getAnnualForecast: (params: unknown) => getAnnualForecast(params) },
}));

const exportToPdf = vi.fn();
vi.mock('@/lib/pdf-export', () => ({ exportToPdf: (options: unknown) => exportToPdf(options) }));

const exportCsvSections = vi.fn();
vi.mock('@/lib/csv-export', () => ({
  exportCsvSections: (...args: unknown[]) => exportCsvSections(...args),
}));

const answer = (over: Partial<AnnualForecast> = {}) => {
  getAnnualForecast.mockImplementation(({ budgetId, year, includeRealizedGains }: AnnualForecastParams) =>
    Promise.resolve(
      forecastFixture({ budgetId, year, realized: includeRealizedGains ? realizedFixture() : null, ...over }),
    ),
  );
};

const renderReport = () => act(async () => void render(<RollingForecastReport />));
const click = (role: string, name: string | RegExp) =>
  act(async () => void fireEvent.click(screen.getByRole(role, { name })));
const rowOf = (name: string) => screen.getByRole('rowheader', { name }).closest('tr') as HTMLElement;
const cellsOf = (name: string) => within(rowOf(name)).getAllByRole('cell');
const digits = (cell: HTMLElement) => (cell.textContent ?? '').replace(/[^\d-]/g, '');

describe('RollingForecastReport', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    getAll.mockResolvedValue([
      { id: 'b0', name: 'Old', isActive: false },
      { id: 'b1', name: 'Household', isActive: true },
    ]);
    answer();
  });

  it('opens on the active budget and the current year, without realized gains', async () => {
    await renderReport();
    expect(getAnnualForecast).toHaveBeenCalledTimes(1);
    expect(getAnnualForecast).toHaveBeenCalledWith({ budgetId: 'b1', year: 2027 });
    expect(digits(cellsOf('Operating Result')[12])).toBe('41590');
    expect(screen.queryByText('Total Forecast Result')).toBeNull();
  });

  it('names each month actual or budget in its header', async () => {
    await renderReport();
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers[4]).toBe('AprActual');
    expect(headers[5]).toBe('MayBudget');
    expect(headers).toHaveLength(14 + 2); // the columns and two section headings
  });

  it('asks for another budget and another year', async () => {
    await renderReport();
    await act(async () => void fireEvent.change(screen.getByRole('combobox'), { target: { value: 'b0' } }));
    expect(getAnnualForecast).toHaveBeenLastCalledWith({ budgetId: 'b0', year: 2027 });
    await click('button', 'Next year');
    expect(getAnnualForecast).toHaveBeenLastCalledWith({ budgetId: 'b0', year: 2028 });
  });

  it('folds and unfolds the subcategories, one group or all', async () => {
    await renderReport();
    await click('button', 'Hide the subcategories of Housing');
    expect(screen.queryByText('Rent')).toBeNull();
    await click('button', 'Expand All');
    expect(screen.getByText('Rent')).toBeInTheDocument();
    await click('button', 'Collapse All');
    expect(screen.queryByText('Rent')).toBeNull();
    expect(screen.getByText('Housing')).toBeInTheDocument();
  });

  it('adds realized gains, the current month included and no later one, with the fees added back', async () => {
    await renderReport();
    expect(screen.getByTestId('trading-charges-note')).toBeInTheDocument();
    await click('switch', 'Include realized capital gains and losses');
    expect(getAnnualForecast).toHaveBeenLastCalledWith({ budgetId: 'b1', year: 2027, includeRealizedGains: true });
    const losses = cellsOf('Realized Capital Losses');
    expect(digits(losses[4])).toBe('-200');
    expect(losses[5].textContent).toBe('');
    expect(digits(cellsOf('Trading fees already in investment results')[12])).toBe('10');
    expect(digits(cellsOf('Total Forecast Result')[12])).toBe('41900');
    // The line says it now, so the note about counting twice would be wrong.
    expect(screen.queryByTestId('trading-charges-note')).toBeNull();
  });

  it('compares with the annual budget on request, and leaves a realized line without one', async () => {
    await renderReport();
    await click('switch', 'Include realized capital gains and losses');
    await click('switch', 'Compare with the annual budget');
    expect(screen.getByRole('columnheader', { name: 'Difference' })).toBeInTheDocument();
    const operating = cellsOf('Operating Result');
    expect(digits(operating[13])).toBe('42000');
    expect(digits(operating[14])).toBe('-410');
    expect(cellsOf('Realized Capital Gains')[14].textContent).toBe('');
  });

  it('colours a difference in a result, never one in a transfer', async () => {
    const transfers = transfersFixture();
    answer({ transfers: { ...transfers, ...figures(Array<number>(12).fill(-200), -3000) } });
    await renderReport();
    await click('switch', 'Compare with the annual budget');
    expect(cellsOf('Operating Result')[14].className).toMatch(/text-red/);
    expect(cellsOf('Net transfers')[14].className).not.toMatch(/text-(red|green)/);
  });

  it('opens the transactions of a finished month and offers nothing on a budget month', async () => {
    await renderReport();
    const cells = cellsOf('Rent');
    expect(within(cells[4]).queryByRole('button')).toBeNull();
    await act(async () => void fireEvent.click(within(cells[0]).getByRole('button')));
    const href = push.mock.calls[0][0] as string;
    expect(href).toContain('categoryIds=rent');
    expect(href).toContain('startDate=2027-01-01');
    expect(href).toContain('endDate=2027-01-31');
  });

  it('marks what nobody budgeted, and keeps transfers under the results', async () => {
    answer({ transfers: transfersFixture() });
    await renderReport();
    expect(within(rowOf('Repairs Not budgeted')).getByText('Not budgeted')).toBeInTheDocument();
    const order = screen.getAllByRole('rowheader').map((h) => h.textContent);
    expect(order.indexOf('Net transfers')).toBeGreaterThan(order.indexOf('Operating Result'));
    expect(screen.getByText(/not part of any result/)).toBeInTheDocument();
  });

  it('labels an unknown figure as partial and names the missing rate', async () => {
    const base = forecastFixture();
    answer({
      valuationComplete: false,
      missingRatePairs: ['JPY->EUR'],
      operatingResult: { ...figures(Array<number>(12).fill(1), 12), total: unknownCell(41000), difference: null },
      income: base.income,
    });
    await renderReport();
    expect(screen.getAllByText(/JPY->EUR/).length).toBeGreaterThan(0);
    expect(cellsOf('Operating Result')[12].textContent).not.toBe(cellsOf('Total income')[12].textContent);
  });

  it('keeps the partial marker beside the drill-down, which says the amount is partial', async () => {
    const report = forecastFixture();
    const [pension] = report.income.rows;
    answer({
      income: { ...report.income, rows: [{ ...pension, months: [unknownCell(4000), ...pension.months.slice(1)] }] },
    });
    await renderReport();
    const [january] = cellsOf('Pension');
    expect(january.querySelector('button button')).toBeNull();
    expect(within(january).getByRole('button', { name: /January 2027.*4,000.*\(partial\)/ })).toBeInTheDocument();
  });

  it('names the security whose sale has no known gain', async () => {
    getAnnualForecast.mockImplementation(({ includeRealizedGains }: AnnualForecastParams) =>
      Promise.resolve(
        forecastFixture({
          realized: includeRealizedGains
            ? realizedFixture({ unknownCount: 1, unknownSecurities: ['ACME'] })
            : null,
        }),
      ),
    );
    await renderReport();
    await click('switch', 'Include realized capital gains and losses');
    expect(screen.getByTestId('realized-gaps-note')).toHaveTextContent('ACME');
  });

  it.each([
    { realized: false, says: [/Of this, \D*10\D* is investment trading fees/], omits: [/No future gains are estimated/, /added back here/] },
    { realized: true, says: [/No future gains are estimated/, /added back here/], omits: [/Of this, \D*10\D* is investment trading fees/] },
  ])('exports what it shows, notes included (realized gains: $realized)', async ({ realized, says, omits }) => {
    await renderReport();
    if (realized) await click('switch', 'Include realized capital gains and losses');
    await click('button', /export/i);
    await act(async () => void fireEvent.click(screen.getByText(/csv/i)));
    await click('button', /export/i);
    await act(async () => void fireEvent.click(screen.getByText(/pdf/i)));

    const [filename, [section]] = exportCsvSections.mock.calls[0] as [string, { rows: unknown[][] }[]];
    expect(filename).toBe('annual-forecast-2027');
    const pdf = exportToPdf.mock.calls[0][0] as { description: string };
    expect(pdf).toMatchObject({ subtitle: 'Household', orientation: 'landscape', filename: 'annual-forecast-2027' });
    const csvNotes = section.rows.filter((row) => row.length === 1).join(' ');
    for (const text of [csvNotes, pdf.description]) {
      for (const note of says) expect(text).toMatch(note);
      for (const note of omits) expect(text).not.toMatch(note);
    }
  });

  it('says so when there is no budget, and asks for no forecast', async () => {
    getAll.mockResolvedValue([]);
    await renderReport();
    expect(screen.getByText('No budgets found. Create a budget to see this report.')).toBeInTheDocument();
    expect(getAnnualForecast).not.toHaveBeenCalled();
  });

  it('shows a failed load as a failure, and retries it', async () => {
    getAnnualForecast.mockRejectedValueOnce(new Error('down'));
    await renderReport();
    expect(screen.queryByRole('table')).toBeNull();
    await click('button', /retry|try again/i);
    expect(screen.getByRole('table')).toBeInTheDocument();
  });
});
