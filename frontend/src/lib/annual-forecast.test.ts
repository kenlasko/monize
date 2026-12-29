import { describe, it, expect } from 'vitest';
import {
  forecastCsvSections,
  forecastLines,
  forecastPdfTable,
  forecastRowName,
  isActualMonth,
  isUnestimated,
  type ForecastLabels,
} from './annual-forecast';
import {
  figures,
  forecastFixture,
  forecastRow,
  realizedFixture,
  transfersFixture,
  unknownCell,
} from '@/test/annual-forecast-fixture';

const labels: ForecastLabels = {
  category: 'Category',
  income: 'Income',
  expenses: 'Expenses',
  totalIncome: 'Total income',
  totalExpenses: 'Total expenses',
  operatingResult: 'Operating Result',
  realizedGains: 'Gains',
  realizedLosses: 'Losses',
  tradingCharges: 'Fees added back',
  totalForecastResult: 'Total Forecast Result',
  transfers: 'Transfers',
  netTransfers: 'Net transfers',
  float: 'Float',
  unknown: 'Unknown',
  uncategorized: 'Uncategorized',
  outsideTransferIncome: 'From outside',
  transfersFrom: (name) => `Transfers from ${name}`,
  ownLine: (name) => `${name} (this category)`,
  month: (monthKey) => monthKey,
  forecast: 'Forecast 2027',
  annualBudget: 'Annual Budget',
  difference: 'Difference',
};

const names = (report = forecastFixture(), collapsed = new Set<string>()) =>
  forecastLines(report, labels, collapsed).map((line) => line.name);

const flat = figures(Array<number>(12).fill(0), 0);

describe('forecastLines', () => {
  it('writes the statement top to bottom, without what was not asked for', () => {
    expect(names()).toEqual([
      'Income', 'Pension', 'Total income',
      'Expenses', 'Housing', 'Rent', 'Repairs', 'Bank Fees', 'Total expenses',
      'Operating Result',
    ]);
  });

  it('puts the realized lines under the operating result and transfers under every result', () => {
    const report = forecastFixture({ realized: realizedFixture(), transfers: transfersFixture() });
    expect(names(report).slice(-8)).toEqual([
      'Operating Result', 'Gains', 'Losses', 'Fees added back', 'Total Forecast Result',
      'Transfers', 'Savings Account', 'Net transfers',
    ]);
  });

  it('leaves the added-back line out when there is no charge to add back', () => {
    expect(names(forecastFixture({ realized: realizedFixture({ tradingCharges: null }) }))).not.toContain('Fees added back');
  });

  it('folds a group to its own subtotal', () => {
    const lines = names(forecastFixture(), new Set(['group:housing']));
    expect(lines).toContain('Housing');
    expect(lines).not.toContain('Rent');
  });
});

describe('forecastRowName', () => {
  it.each([
    [{ kind: 'uncategorized' as const }, 'Uncategorized'],
    [{ kind: 'outsideTransferIncome' as const }, 'From outside'],
    [{ isFloat: true as const }, 'Float'],
    [{ name: '' }, 'Unknown'],
    [{ isTransfer: true as const, isTransferIn: true as const }, 'Transfers from Food'],
    [{ ownLineOfGroup: true as const }, 'Food (this category)'],
    [{}, 'Food'],
  ])('names %o', (over, expected) => {
    expect(forecastRowName(forecastRow({ key: 'food', name: 'Food', ...over }, flat), labels)).toBe(expected);
  });
});

describe('the months', () => {
  it('are actual through the last finished one, and none is before the year begins', () => {
    const report = forecastFixture();
    expect(report.months.map((_, i) => isActualMonth(report, i)).filter(Boolean)).toHaveLength(4);
    expect(isActualMonth(forecastFixture({ actualThrough: null }), 0)).toBe(false);
  });

  it('hold a realized figure through the current month and none after it', () => {
    const report = forecastFixture({ realized: realizedFixture() });
    const gains = forecastLines(report, labels, new Set()).find((line) => line.key === 'realized-gains')!;
    expect(isUnestimated(report, gains, 4)).toBe(false);
    expect(isUnestimated(report, gains, 5)).toBe(true);
  });
});

describe('forecastCsvSections', () => {
  const csvRow = (rows: unknown[][], name: string) => rows.find((r) => String(r[0]).trim() === name)!;

  it('writes every row, the comparison when asked, and the notes last', () => {
    const [{ headers, rows }] = forecastCsvSections(forecastFixture(), labels, true, ['A note']);
    expect(headers).toHaveLength(16);
    expect(csvRow(rows, 'Operating Result').slice(-3)).toEqual([41590, 42000, -410]);
    expect(csvRow(rows, 'Rent')[0]).toBe('  Rent');
    expect(rows.at(-1)).toEqual(['A note']);
  });

  it('leaves an unknown figure and a month nobody estimates empty, never zero', () => {
    const report = forecastFixture({ realized: realizedFixture() });
    const income = { ...report.income, months: [unknownCell(4000), ...report.income.months.slice(1)] };
    const [{ headers, rows }] = forecastCsvSections({ ...report, income }, labels, false, []);
    expect(headers).toHaveLength(14);
    expect(csvRow(rows, 'Total income')[1]).toBeNull();
    expect(csvRow(rows, 'Losses').slice(5, 8)).toEqual([-200, null, null]);
  });

  it('has no budget to compare a realized gain with', () => {
    const [{ rows }] = forecastCsvSections(forecastFixture({ realized: realizedFixture() }), labels, true, []);
    expect(csvRow(rows, 'Gains').slice(-3)).toEqual([500, null, null]);
    expect(csvRow(rows, 'Total Forecast Result').slice(-3)).toEqual([41900, null, null]);
  });
});

describe('forecastPdfTable', () => {
  const pdf = (compare: boolean, collapsed = new Set<string>()) =>
    forecastPdfTable(
      forecastFixture({ realized: realizedFixture() }),
      labels,
      compare,
      collapsed,
      (cell) => `f${cell.known}`,
      (difference) => `d${difference}`,
    );
  const pdfRow = (rows: ReturnType<typeof pdf>['rows'], name: string) =>
    rows.find((r) => (r[0] as { text: string }).text === name) as { text: string; textColor?: number[] }[];

  it('prints what is unfolded on screen, every row as wide as the header', () => {
    const { headers, rows } = pdf(true, new Set(['group:housing']));
    expect(rows.every((r) => r.length === headers.length)).toBe(true);
    expect(pdfRow(rows, 'Rent')).toBeUndefined();
    expect(pdfRow(rows, 'Operating Result').at(-1)!.text).toBe('d-410');
  });

  it('greys a budget month but never a realized figure', () => {
    const { rows } = pdf(false);
    const pension = pdfRow(rows, 'Pension');
    expect(pension[4].textColor).toBeUndefined();
    expect(pension[5].textColor).toBeDefined();
    const losses = pdfRow(rows, 'Losses');
    expect(losses[5]).toMatchObject({ text: 'f-200' });
    expect(losses[5].textColor).toBeUndefined();
    expect(losses[6].text).toBe('');
  });
});
