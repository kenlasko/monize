import { cloneElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import type { PieProps, PieSectorShapeProps } from 'recharts';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@/test/render';
import { usePreferencesStore } from '@/store/preferencesStore';
import { downloadBlob } from '@/lib/download';
import { exportToPdf } from '@/lib/pdf-export';
import type { AggregatedDataPoint } from '@/types/custom-report';
import { CustomReportViewer } from './CustomReportViewer';

const { getById, execute, push } = vi.hoisted(() => ({
  getById: vi.fn(), execute: vi.fn(), push: vi.fn(),
}));
vi.mock('@/lib/custom-reports', () => ({ customReportsApi: { getById, execute } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/lib/download', () => ({ downloadBlob: vi.fn() }));
vi.mock('@/lib/pdf-export', () => ({ exportToPdf: vi.fn() }));
vi.mock('./ReportDetailHeader', () => ({ ReportDetailHeader: () => null }));

// jsdom supplies no layout. Give the real chart dimensions and expose the
// angles Recharts actually draws, with no animation between measurements.
vi.mock('recharts', async (load) => {
  const chart = await load<typeof import('recharts')>();
  return {
    ...chart,
    ResponsiveContainer: ({ children }: { children: ReactElement<{ width: number; height: number }> }) =>
      cloneElement(children, { width: 500, height: 320 }),
    Pie: (props: PieProps) => (
      <chart.Pie {...props} isAnimationActive={false} shape={(s: PieSectorShapeProps) => (
        <chart.Sector cx={s.cx} cy={s.cy} innerRadius={s.innerRadius} outerRadius={s.outerRadius}
          startAngle={s.startAngle} endAngle={s.endAngle} fill={s.fill}
          data-sweep={s.endAngle - s.startAngle} data-testid={`slice-${s.index}`} />
      )} />
    ),
  };
});

async function openPie(
  data: AggregatedDataPoint[],
  total: number | null,
  metric: string,
  groupBy = 'CATEGORY',
  transferMeasure?: string,
  knownTotal = total ?? 0,
) {
  const report = {
    viewType: 'PIE_CHART', groupBy, name: 'Saved Pie', filters: {},
    config: { metric, direction: 'BOTH', includeTransfers: !!transferMeasure, transferMeasure },
  };
  getById.mockResolvedValue(report);
  execute.mockResolvedValue({
    ...report, currency: 'CAD', data, summary: { total, count: data.length, knownTotal },
    ...(total === null && { missingCurrencies: ['CHF'], excludedCount: 1 }),
    timeframe: { startDate: '2026-01-01', endDate: '2026-01-31', label: 'January' },
  });
  await act(async () => { render(<CustomReportViewer reportId="pie" />); });
  expect(screen.getByText('Pie Chart')).toBeVisible();
}

function exportedCsv() {
  const blob = vi.mocked(downloadBlob).mock.calls[0][0];
  return new Promise<string>(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob);
  });
}

function sweep(index: number) {
  return Number(screen.getByTestId(`slice-${index}`).getAttribute('data-sweep'));
}

const explanation = /slice sizes use absolute values/i;

describe('saved Custom Report pie', () => {
  const initialPreferences = usePreferencesStore.getState().preferences;
  afterEach(() => {
    cleanup();
    usePreferencesStore.setState({ preferences: initialPreferences });
  });
  beforeEach(() => {
    vi.clearAllMocks();
    usePreferencesStore.getState().updatePreferences({ defaultCurrency: 'JPY', numberFormat: 'en-US' });
  });

  it.each([
    { name: 'one outgoing transfer', row: { label: 'Transfer', value: -7 }, metric: 'NONE', groupBy: 'NONE', measure: 'OUTGOING', amount: '-$7.00' },
    { name: 'spending 40 against a plan of 200', row: { label: 'Food', value: -160, actual: 40, budgeted: 200 }, metric: 'BUDGET_VARIANCE', groupBy: 'CATEGORY', measure: undefined, amount: '-$160.00' },
  ])('draws a full circle and retains the signed CAD amount for $name', async ({ row, metric, groupBy, measure, amount }) => {
    await openPie([row], row.value, metric, groupBy, measure);
    expect(sweep(0)).toBe(360);
    expect(screen.getByRole('button', { name: `${row.label} ${amount}` })).toBeVisible();
    expect(screen.getByText('1 transaction').previousElementSibling).toHaveTextContent(amount);
    expect(screen.queryByText(explanation)).toBeNull();
  });

  it.each([
    { positive: 60, negative: -60, total: '$0.00', ratio: 1 },
    { positive: 80, negative: -20, total: '$60.00', ratio: 4 },
  ])('keeps the total $total and plots $positive and $negative by magnitude', async ({ positive, negative, total, ratio }) => {
    const zeroId = '11111111-1111-4111-8111-111111111111';
    await openPie([
      { label: 'Groceries', value: positive, percentage: 50 },
      { label: 'Transport', value: negative, percentage: 50 },
      { label: 'Rent', value: 0, id: zeroId },
    ], positive + negative, 'BUDGET_VARIANCE');
    expect(sweep(0) / sweep(1)).toBeCloseTo(ratio);
    expect(screen.queryByTestId('slice-2')).toBeNull();
    expect(screen.getByText('3 transactions').previousElementSibling).toHaveTextContent(total);
    expect(screen.getByText(explanation)).toBeVisible();
    const credit = screen.getByRole('button', { name: `Groceries $${positive}.00` });
    const debit = screen.getByRole('button', { name: `Transport -$${Math.abs(negative)}.00` });
    const zero = screen.getByRole('button', { name: 'Rent $0.00' });
    const user = userEvent.setup();
    credit.focus();
    await user.tab();
    expect(debit).toHaveFocus();
    await user.tab();
    expect(zero).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(push).toHaveBeenCalledWith(expect.stringContaining(zeroId));
    fireEvent.mouseEnter(screen.getByTestId('slice-1').closest('g.recharts-pie-sector')!);
    const tooltip = document.querySelector('.recharts-tooltip-wrapper') as HTMLElement;
    expect(await within(tooltip).findByText(`-$${Math.abs(negative)}.00`)).toBeVisible();
    expect(tooltip).not.toHaveTextContent('%');
    await user.click(screen.getByRole('button', { name: 'Export' }));
    await user.click(screen.getByRole('button', { name: 'PDF' }));
    expect(exportToPdf).toHaveBeenCalledWith(expect.objectContaining({
      description: screen.getByText(explanation).textContent,
      tableData: expect.objectContaining({ totalRow: expect.arrayContaining([total]) }),
    }));
  });

  it('uses the full circle for one nonzero amount beside a zero', async () => {
    await openPie([{ label: 'Transfer', value: -7 }, { label: 'Balanced', value: 0 }], -7, 'BUDGET_VARIANCE');
    expect(sweep(0)).toBe(360);
    expect(screen.queryByTestId('slice-1')).toBeNull();
    expect(screen.getByRole('button', { name: 'Balanced $0.00' })).toBeVisible();
  });

  it('gives each of 180 signed rows its share of the circle', async () => {
    const data = Array.from({ length: 180 }, (_, i) => ({ label: `Transaction ${i + 1}`, value: i % 2 ? -1 : 1 }));
    await openPie(data, 0, 'NONE', 'NONE');
    const sectors = screen.getAllByTestId(/^slice-/);
    expect(sectors).toHaveLength(180);
    for (const sector of sectors) expect(Number(sector.getAttribute('data-sweep'))).toBeCloseTo(2);
    expect(screen.getByRole('button', { name: 'Transaction 180 -$1.00' })).toBeVisible();
  });

  it('distinguishes a missing amount from zero and opens its group with the keyboard', async () => {
    const id = '22222222-2222-4222-8222-222222222222';
    await openPie([
      { label: 'Balanced', value: 0 },
      { label: 'Unpriced', value: null, id, incomplete: true },
    ], null, 'BUDGET_VARIANCE');
    expect(screen.queryAllByTestId(/^slice-/)).toHaveLength(0);
    expect(screen.getByTestId('partial-total-marker')).toBeVisible();
    const user = userEvent.setup();
    screen.getByRole('button', { name: 'Balanced $0.00' }).focus();
    await user.tab();
    expect(screen.getByRole('button', { name: /Unpriced Amount not available.*rate is missing/ })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(push).toHaveBeenLastCalledWith(expect.stringContaining(id));
  });

  it('preserves ordinary positive amounts and category colours', async () => {
    await openPie([
      { label: 'Rent', value: 90, color: '#123456' },
      { label: 'Bills', value: 30, color: '#abcdef' },
    ], 120, 'TOTAL_AMOUNT');
    expect(sweep(0) / sweep(1)).toBeCloseTo(3);
    expect(screen.getByTestId('slice-0')).toHaveAttribute('fill', '#123456');
    expect(screen.getByRole('button', { name: 'Rent $90.00' })).toBeVisible();
    expect(screen.getByText('2 transactions').previousElementSibling).toHaveTextContent('$120.00');
    expect(screen.queryByText(explanation)).toBeNull();
  });

  it.each([
    { name: 'before a budget is created', budget: false, amount: 30, total: 100, tooltip: '$30.00 (30.0%)' },
    { name: 'after subtracting the plan', budget: true, amount: 20, total: 80, tooltip: '$20.00' },
  ])('handles shares of actuals $name in Budget Variance', async ({ budget, amount, total, tooltip }) => {
    await openPie([
      { label: 'Bills', value: amount, percentage: 30, ...(budget && { actual: 30, budgeted: 10 }) },
      { label: 'Rent', value: total - amount, percentage: 70, ...(budget && { actual: 70, budgeted: 10 }) },
      { label: 'Unpriced', value: null, incomplete: true },
    ], null, 'BUDGET_VARIANCE', 'CATEGORY', undefined, total);
    fireEvent.mouseEnter(screen.getByTestId('slice-0').closest('g.recharts-pie-sector')!);
    const shown = document.querySelector('.recharts-tooltip-wrapper') as HTMLElement;
    expect(await within(shown).findByText(tooltip, { exact: true })).toBeVisible();
  });

  const payees = (count: number, sign = 1) => Array.from({ length: count }, (_, index) => ({
    label: `Payee ${index + 1}`, value: sign * (index + 1),
    id: `11111111-1111-4111-8111-${String(index + 1).padStart(12, '0')}`,
  }));

  it('shows 15 individual sectors beside a zero and a missing amount', async () => {
    await openPie([...payees(15), { label: 'Zero', value: 0 }, { label: 'Missing', value: null }],
      null, 'TOTAL_AMOUNT', 'PAYEE', undefined, 120);
    expect(screen.getAllByTestId(/^slice-/)).toHaveLength(15);
    expect(screen.queryByRole('button', { name: /Other \(/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Payee 1 $1.00' })).toBeVisible();
    expect(screen.getByRole('button', { name: /Missing Amount not available/ })).toBeVisible();
    expect(screen.getByText('17 transactions').previousElementSibling).toHaveTextContent('$120.00');
  });

  it.each([1, -1])('groups the two smallest magnitudes and preserves the signed source rows (sign %i)', async sign => {
    const rows = payees(16, sign);
    if (sign < 0) rows.reverse();
    const prefix = sign < 0 ? '-$' : '$';
    await openPie(rows, sign * 136, 'TOTAL_AMOUNT', 'PAYEE');
    expect(screen.getAllByTestId(/^slice-/)).toHaveLength(15);
    expect(sweep(14) / sweep(0)).toBeCloseTo(3 / 16);
    const group = screen.getByRole('button', { name: `Other (2) ${prefix}3.00` });
    expect(group).toHaveAttribute('aria-expanded', 'false');
    const swatch = group.querySelector<HTMLElement>('.rounded-full');
    expect(swatch?.style.backgroundColor).toBe(screen.getByTestId('slice-14').getAttribute('fill'));
    for (let n = 3; n <= 16; n++) expect(screen.getByRole('button', { name: `Payee ${n} ${prefix}${n}.00` })).toBeVisible();
    expect(screen.getByText('16 transactions').previousElementSibling).toHaveTextContent(`${prefix}136.00`);

    const user = userEvent.setup();
    await user.click(screen.getByTestId('slice-14'));
    const list = screen.getByRole('list', { name: 'Other (2)' });
    expect(within(list).getAllByRole('listitem').map(item => item.textContent)).toEqual([
      `Payee 2 ${prefix}2.00`, `Payee 1 ${prefix}1.00`,
    ]);
    expect(push).not.toHaveBeenCalled();
    group.focus();
    await user.keyboard('{Enter}');
    expect(group).toHaveAttribute('aria-expanded', 'false');
    expect(list).not.toBeInTheDocument();
    await user.keyboard(' ');
    await user.click(screen.getByRole('button', { name: 'Payee 1' }));
    expect(push).toHaveBeenLastCalledWith(expect.stringContaining(payees(1)[0].id));

    await user.click(screen.getByRole('button', { name: 'Export' }));
    await user.click(screen.getByRole('button', { name: 'CSV' }));
    const csv = await exportedCsv();
    for (const row of rows) expect(csv).toContain(`${row.label},${row.value},`);
    expect(csv).not.toContain('Other (2)');
    await user.click(screen.getByRole('button', { name: 'Export' }));
    await user.click(screen.getByRole('button', { name: 'PDF' }));
    expect(exportToPdf).toHaveBeenCalledWith(expect.objectContaining({
      tableData: expect.objectContaining({
        rows: rows.map(row => expect.arrayContaining([row.label, `${prefix}${Math.abs(row.value)}.00`])),
        totalRow: expect.arrayContaining([`${prefix}136.00`]),
      }),
    }));
  });

  it('groups only nonzero values and retains incomplete and zero entries in the legend', async () => {
    await openPie([...payees(17), { label: 'Zero', value: 0 }, { label: 'Missing', value: null, incomplete: true }],
      null, 'TOTAL_AMOUNT', 'PAYEE', undefined, 153);
    expect(screen.getAllByTestId(/^slice-/)).toHaveLength(15);
    expect(screen.getByRole('button', { name: 'Other (3) $6.00' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Zero $0.00' })).toBeVisible();
    expect(screen.getByRole('button', { name: /Missing Amount not available/ })).toBeVisible();
    expect(screen.getByTestId('partial-total-marker')).toBeVisible();
  });

  it('keeps count units in the group and its expanded members', async () => {
    await openPie(payees(16), 136, 'COUNT', 'PAYEE');
    await userEvent.click(screen.getByRole('button', { name: 'Other (2) 3' }));
    expect(screen.getByRole('list', { name: 'Other (2)' })).toHaveTextContent('Payee 2 2Payee 1 1');
    expect(screen.getByText('16 transactions').previousElementSibling).toHaveTextContent(/^136$/);
  });

  it('retains each share of an all-outgoing list in tooltips, CSV and PDF', async () => {
    await openPie([
      { label: 'Savings', value: -7, percentage: 35 },
      { label: 'Mortgage', value: -13, percentage: 65 },
    ], -20, 'NONE', 'NONE', 'OUTGOING');
    expect(sweep(0) / sweep(1)).toBeCloseTo(7 / 13);
    expect(screen.getByText('2 transactions').previousElementSibling).toHaveTextContent('-$20.00');
    for (const [index, expected] of ['-$7.00 (35.0%)', '-$13.00 (65.0%)'].entries()) {
      fireEvent.mouseEnter(screen.getByTestId(`slice-${index}`).closest('g.recharts-pie-sector')!);
      await waitFor(() => expect(document.querySelector('.recharts-tooltip-wrapper')).toHaveTextContent(expected));
    }
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Export' }));
    await user.click(screen.getByRole('button', { name: 'CSV' }));
    const csv = await exportedCsv();
    expect(csv).toContain('Savings,-7,35,');
    expect(csv).toContain('Mortgage,-13,65,');
    expect(csv).toContain('Outgoing transfers,-20,100,');
    await user.click(screen.getByRole('button', { name: 'Export' }));
    await user.click(screen.getByRole('button', { name: 'PDF' }));
    await waitFor(() => expect(exportToPdf).toHaveBeenCalledWith(expect.objectContaining({
      description: undefined,
      tableData: expect.objectContaining({
        rows: [expect.arrayContaining(['Savings', '-$7.00', '35.0%']), expect.arrayContaining(['Mortgage', '-$13.00', '65.0%'])],
        totalRow: expect.arrayContaining(['-$20.00', '100.0%']),
      }),
    })));
  });

  it('preserves the grouped outgoing transfer amount and its server-provided share', async () => {
    await openPie([
      { label: 'Savings', value: 7, percentage: 34.9 },
      { label: 'Other account', value: 13, percentage: 65.1 },
    ], 20, 'TOTAL_AMOUNT', 'CATEGORY', 'OUTGOING');
    expect(sweep(0) / sweep(1)).toBeCloseTo(7 / 13);
    expect(screen.getByText('2 transactions').previousElementSibling).toHaveTextContent('$20.00');
    expect(screen.getByRole('button', { name: 'Savings $7.00' })).toBeVisible();
    expect(screen.queryByText(explanation)).toBeNull();
    fireEvent.mouseEnter(screen.getByTestId('slice-0').closest('g.recharts-pie-sector')!);
    await waitFor(() => expect(document.querySelector('.recharts-tooltip-wrapper')).toHaveTextContent('$7.00 (34.9%)'));
  });
});
