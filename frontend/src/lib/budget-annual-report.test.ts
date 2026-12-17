import { describe, it, expect } from 'vitest';
import {
  annualCsvSections,
  annualGroupKeys,
  annualPdfTables,
  annualRowHref,
  annualRowName,
  flattenAnnualRows,
  monthBounds,
  type AnnualExportLabels,
  type AnnualRowLabels,
} from './budget-annual-report';
import type { AnnualReportCell, AnnualReportRow, BudgetAnnualReport } from '@/types/budget';

const cell = (budgeted: number, actual: number | null, knownActual = actual ?? 0): AnnualReportCell => ({
  budgeted,
  actual,
  knownActual,
  variance: actual === null ? null : actual - budgeted,
  ...(actual === null ? { missingRatePairs: ['JPY->EUR'] } : {}),
});

const months = (budgeted: number, actual: number | null): AnnualReportCell[] =>
  Array.from({ length: 12 }, () => cell(budgeted, actual));

const row = (over: Partial<AnnualReportRow>): AnnualReportRow => ({
  key: 'k',
  kind: 'line',
  budgetCategoryId: 'bc',
  categoryId: 'c',
  name: 'Name',
  months: months(0, 0),
  total: cell(0, 0),
  ytd: null,
  children: [],
  ...over,
});

const labels: AnnualRowLabels = {
  float: 'Float',
  unknown: 'Unknown',
  outsideTransferIncome: 'Transfers from outside',
  transfersFrom: (name) => `Transfers from ${name}`,
  ownLine: (name) => `${name} (this category)`,
};

// Housing (group): its own line, and Rent beneath it.
const housing = row({
  key: 'group:housing',
  kind: 'group',
  budgetCategoryId: null,
  categoryId: 'housing',
  name: 'Housing',
  children: [
    row({ key: 'own', categoryId: 'housing', name: 'Housing', ownLineOfGroup: true }),
    row({ key: 'rent', categoryId: 'rent', name: 'Rent' }),
  ],
});

describe('flattenAnnualRows', () => {
  it('lists a group and its children depth first, and hides the children of a collapsed group', () => {
    const open = flattenAnnualRows([housing], new Set());
    expect(open.map((r) => [r.row.key, r.depth, r.hasChildren, r.expanded])).toEqual([
      ['group:housing', 0, true, true],
      ['own', 1, false, false],
      ['rent', 1, false, false],
    ]);
    const shut = flattenAnnualRows([housing], new Set(['group:housing']));
    expect(shut.map((r) => [r.row.key, r.expanded])).toEqual([['group:housing', false]]);
  });

  it('names every group for Collapse all', () => {
    expect(annualGroupKeys([housing, row({ key: 'solo' })])).toEqual(['group:housing']);
  });
});

describe('annualRowName', () => {
  it('names the rows the server leaves to the client', () => {
    expect(annualRowName(row({ isFloat: true, name: '' }), 'expense', labels)).toBe('Float');
    expect(annualRowName(row({ kind: 'outsideTransferIncome', name: '' }), 'income', labels)).toBe(
      'Transfers from outside',
    );
    expect(annualRowName(row({ isTransfer: true, name: 'Savings' }), 'income', labels)).toBe(
      'Transfers from Savings',
    );
    expect(annualRowName(row({ isTransfer: true, name: 'Savings' }), 'expense', labels)).toBe('Savings');
    expect(annualRowName(housing.children[0], 'expense', labels)).toBe('Housing (this category)');
    expect(annualRowName(row({ name: '' }), 'expense', labels)).toBe('Unknown');
  });
});

describe('monthBounds', () => {
  it('ends each month on its last day, February by the leap year', () => {
    expect(monthBounds('2027-01')).toEqual({ startDate: '2027-01-01', endDate: '2027-01-31' });
    expect(monthBounds('2027-02').endDate).toBe('2027-02-28');
    expect(monthBounds('2028-02').endDate).toBe('2028-02-29');
    expect(monthBounds('2100-02').endDate).toBe('2100-02-28');
    expect(monthBounds('2027-04').endDate).toBe('2027-04-30');
  });
});

describe('annualRowHref', () => {
  it('opens a line by its category, a group by its lines and the float by what it counted', () => {
    expect(annualRowHref('b1', housing.children[1], '2027-03-01', '2027-03-31')).toBe(
      '/transactions?categoryIds=rent&accountStatus=all&startDate=2027-03-01&endDate=2027-03-31',
    );
    expect(annualRowHref('b1', housing, '2027-01-01', '2027-12-31')).toContain(
      'categoryIds=housing%2Crent',
    );
    expect(annualRowHref('b1', row({ isFloat: true, categoryId: null }), '2027-03-01', '2027-03-31')).toContain(
      'floatBudgetId=b1',
    );
  });

  it('leads nowhere from a transfer line or the outside transfers row', () => {
    expect(annualRowHref('b1', row({ isTransfer: true, categoryId: null }), '2027-03-01', '2027-03-31')).toBeNull();
    expect(
      annualRowHref('b1', row({ kind: 'outsideTransferIncome', categoryId: null }), '2027-03-01', '2027-03-31'),
    ).toBeNull();
  });
});

const report: BudgetAnnualReport = {
  budgetId: 'b1',
  year: 2027,
  currencyCode: 'EUR',
  months: Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, '0')}`),
  ytdThrough: '2027-03',
  income: {
    rows: [row({ key: 'pension', name: 'Pension', months: months(2000, 2000), total: cell(24000, 24000), ytd: cell(6000, 6000) })],
    months: months(2000, 2000),
    total: cell(24000, 24000),
    ytd: cell(6000, 6000),
  },
  expense: {
    rows: [
      row({
        key: 'groceries',
        name: 'Groceries',
        months: [cell(500, 2.5), ...months(500, null).slice(1)],
        total: cell(6000, null, 2.5),
        ytd: cell(1500, null, 2.5),
      }),
    ],
    months: [cell(500, 2.5), ...months(500, null).slice(1)],
    total: cell(6000, null, 2.5),
    ytd: cell(1500, null, 2.5),
  },
  net: { months: months(1500, null), total: cell(18000, null), ytd: cell(4500, null) },
  valuationComplete: false,
  missingRatePairs: ['JPY->EUR'],
};

const exportLabels: AnnualExportLabels = {
  rowLabels: labels,
  income: 'Income',
  expenses: 'Expenses',
  totalIncome: 'Total income',
  totalExpenses: 'Total expenses',
  netCashFlow: 'Net cash flow',
  line: 'Category',
  year: 'Year',
  ytd: 'YTD',
  budgeted: 'Budget',
  actual: 'Actual',
  variance: 'Variance',
  month: (m) => m.slice(5),
  partialNote: 'No rate for JPY->EUR',
};

describe('annualCsvSections', () => {
  it('writes money as numbers and an unknown actual as an empty cell, never zero', () => {
    const [income, expense, net] = annualCsvSections(report, exportLabels);
    // Line, 12 months, the year and the YTD, three figures each.
    expect(income.headers).toHaveLength(1 + 14 * 3);
    expect(income.headers?.slice(0, 4)).toEqual(['Category', '01 Budget', '01 Actual', '01 Variance']);
    expect(income.headers?.slice(-3)).toEqual(['YTD Budget', 'YTD Actual', 'YTD Variance']);
    expect(income.rows[0].slice(0, 4)).toEqual(['Pension', 2000, 2000, 0]);
    expect(income.rows[1][0]).toBe('Total income');
    // The export holds the server's figure as a number (2.5), not formatted text.
    expect(expense.rows[0].slice(1, 7)).toEqual([500, 2.5, -497.5, 500, null, null]);
    expect(net.rows.at(-1)).toEqual(['No rate for JPY->EUR']);
  });

  it('writes an unknown plan as an empty cell and keeps its known actual', () => {
    const planUnknown: AnnualReportCell = {
      ...cell(1200, 480),
      variance: null,
      budgetedComplete: false,
      budgetedMissingRatePairs: ['USD->EUR'],
    };
    const linked = {
      ...report,
      expense: {
        ...report.expense,
        rows: [row({ key: 'g', name: 'Groceries', months: [planUnknown, ...months(0, 0).slice(1)] })],
      },
    };
    const [, expense] = annualCsvSections(linked, exportLabels);
    expect(expense.rows[0].slice(1, 4)).toEqual([null, 480, null]);
    const [budgeted] = annualPdfTables(linked, exportLabels, (v) => `€${v}`, (known) => `€${known} (partial)`);
    expect(budgeted.rows.find((r) => r[0].trim() === 'Groceries')?.[1]).toBe('€1200 (partial)');
  });

  it('leaves the YTD columns out of a report without one', () => {
    const [income] = annualCsvSections({ ...report, ytdThrough: null }, exportLabels);
    expect(income.headers).toHaveLength(1 + 13 * 3);
  });
});

describe('annualPdfTables', () => {
  it('writes one table per figure, formatted the way the screen formats it', () => {
    const tables = annualPdfTables(
      report,
      exportLabels,
      (v) => `€${v.toFixed(2)}`,
      (known) => `€${known.toFixed(2)} (partial)`,
    );
    expect(tables.map((t) => t.title)).toEqual(['Budget', 'Actual', 'Variance']);
    const actual = tables[1];
    expect(actual.headers).toHaveLength(1 + 14);
    const groceries = actual.rows.find((r) => r[0].trim() === 'Groceries');
    expect(groceries?.slice(1, 3)).toEqual(['€2.50', '€0.00 (partial)']);
    // Every row spans the header, a section's caption row included.
    expect(actual.rows.every((r) => r.length === actual.headers.length)).toBe(true);
    const variance = tables[2].rows.find((r) => r[0].trim() === 'Groceries');
    expect(variance?.[2]).toBe('');
  });
});
