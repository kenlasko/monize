import { describe, it, expect } from 'vitest';
import {
  annualReportLines,
  budgetPlanEditable,
  copyActualsIntoPlan,
  lineMonthAmount,
  linePlanEditable,
  monthRange,
  planCellIsOwn,
  planCellValue,
  planChanges,
  planMonths,
  planTotals,
  withPlanEdits,
  withoutSaved,
} from './budget-plan';
import type { AnnualReportCell, AnnualReportRow, BudgetAnnualReport, BudgetCategory } from '@/types/budget';

const line = (
  id: string,
  amount: number,
  months: Record<string, number> = {},
  over: Partial<BudgetCategory> = {},
) =>
  ({
    id,
    amount,
    isIncome: false,
    rolloverType: 'NONE',
    monthAmounts: Object.entries(months).map(([m, a]) => ({
      id: `${id}-${m}`,
      budgetCategoryId: id,
      month: `${m}-01`,
      amount: a,
    })),
    ...over,
  }) as BudgetCategory;

const cell = (actual: number | null): AnnualReportCell => ({
  budgeted: 0,
  actual,
  knownActual: actual ?? 0,
  variance: null,
});

const row = (id: string, actuals: (number | null)[], children: AnnualReportRow[] = []): AnnualReportRow => ({
  key: id,
  kind: children.length ? 'group' : 'line',
  budgetCategoryId: children.length ? null : id,
  categoryId: null,
  name: id,
  months: actuals.map(cell),
  total: cell(0),
  ytd: null,
  children,
});

const report = (rows: AnnualReportRow[]): BudgetAnnualReport => {
  const section = { rows, months: [], total: cell(0), ytd: null };
  return {
    budgetId: 'b',
    year: 2026,
    currencyCode: 'EUR',
    months: planMonths(2026),
    ytdThrough: '2026-12',
    income: { ...section, rows: [] },
    expense: section,
    net: { months: [], total: cell(0), ytd: null },
    valuationComplete: true,
    missingRatePairs: [],
  };
};

describe('budget-plan', () => {
  it('lists the twelve months of a year', () => {
    expect(planMonths(2027)).toHaveLength(12);
    expect(planMonths(2027)[0]).toBe('2027-01');
    expect(planMonths(2027)[11]).toBe('2027-12');
  });

  it('reads a stored month amount, else the line amount', () => {
    const l = line('a', 500, { '2027-01': 1200, '2027-02': 0 });
    expect(lineMonthAmount(l, '2027-01')).toBe(1200);
    expect(lineMonthAmount(l, '2027-02')).toBe(0);
    expect(lineMonthAmount(l, '2027-03')).toBe(500);
  });

  it('offers the plan only on a Fixed monthly budget that is not income-linked, and not on a rolling line', () => {
    const fixed = { strategy: 'FIXED', incomeLinked: false, budgetType: 'MONTHLY' } as const;
    expect(budgetPlanEditable(fixed)).toBe(true);
    expect(budgetPlanEditable({ ...fixed, strategy: 'ROLLOVER' })).toBe(false);
    expect(budgetPlanEditable({ ...fixed, incomeLinked: true })).toBe(false);
    expect(budgetPlanEditable({ ...fixed, budgetType: 'ANNUAL' })).toBe(false);
    expect(linePlanEditable(fixed, { rolloverType: 'NONE' })).toBe(true);
    expect(linePlanEditable(fixed, { rolloverType: 'MONTHLY' })).toBe(false);
  });

  it('shows the draft over the stored plan, a cleared month as the line amount', () => {
    const l = line('a', 500, { '2027-01': 1200 });
    const draft = withPlanEdits({}, 'a', { '2027-01': null, '2027-02': 700 });
    expect(planCellValue(l, draft, '2027-01')).toBe(500);
    expect(planCellValue(l, draft, '2027-02')).toBe(700);
    expect(planCellValue(l, draft, '2027-03')).toBe(500);
    expect(planCellIsOwn(l, draft, '2027-01')).toBe(false);
    expect(planCellIsOwn(l, draft, '2027-02')).toBe(true);
    expect(planCellIsOwn(l, {}, '2027-01')).toBe(true);
  });

  it('sends only the cells that differ from what is stored', () => {
    const l = line('a', 500, { '2027-01': 1200 });
    const draft = withPlanEdits({}, 'a', {
      '2027-01': 1200, // unchanged
      '2027-02': 700, // new
      '2027-03': null, // clearing a month that stores nothing
    });
    expect(planChanges([l], draft)).toEqual([
      { budgetCategoryId: 'a', month: '2027-02', amount: 700 },
    ]);
    const cleared = withPlanEdits({}, 'a', { '2027-01': null });
    expect(planChanges([l], cleared)).toEqual([
      { budgetCategoryId: 'a', month: '2027-01', amount: null },
    ]);
  });

  it('totals the plan by line, by side and as the net cash flow', () => {
    const months = planMonths(2027);
    const pension = line('p', 2000, { '2027-04': 4000, '2027-10': 4000 }, { isIncome: true });
    const insurance = line('i', 0, { '2027-01': 1200 });
    const groceries = line('g', 500);
    const totals = planTotals([pension, insurance, groceries], {}, months, 4);
    expect(totals.lineYear).toEqual({ p: 28000, i: 1200, g: 6000 });
    expect(totals.income[3]).toBe(4000);
    expect(totals.expense[0]).toBe(1700);
    expect(totals.net[0]).toBe(300);
    expect(totals.net[1]).toBe(1500);
    expect(totals.netYear).toBe(20800);
    // An edit moves the totals before it is saved.
    const edited = planTotals([pension, insurance, groceries], withPlanEdits({}, 'g', { '2027-01': 0 }), months, 4);
    expect(edited.expense[0]).toBe(1200);
  });

  it('finds line rows nested under a group', () => {
    const r = report([row('group', [], [row('child', [1])])]);
    expect([...annualReportLines(r).keys()]).toEqual(['child']);
  });

  it('copies known actuals into the plan by month number, never an unknown one, never below zero', () => {
    const lastYear = report([
      row('a', [480, null, -20, 300, 0, 0, 0, 0, 0, 0, 0, 0]),
    ]);
    const { draft, skippedUnknown } = copyActualsIntoPlan(
      {},
      lastYear,
      ['a', 'missing'],
      ['2027-01', '2027-02', '2027-03'],
      '2027-06',
    );
    expect(draft).toEqual({ a: { '2027-01': 480, '2027-03': 0 } });
    expect(skippedUnknown).toBe(1);
  });

  it('leaves the months that have not finished as they were, rather than planning them at zero or a part', () => {
    // This year's report on 10 March: March is under way and April onwards has not begun.
    const thisYear = { ...report([row('a', [480, 510, 40, 0, 0, 0, 0, 0, 0, 0, 0, 0])]), year: 2027, ytdThrough: '2027-03' };
    const { draft, skippedFuture } = copyActualsIntoPlan({}, thisYear, ['a'], planMonths(2027), '2027-03');
    expect(draft).toEqual({ a: { '2027-01': 480, '2027-02': 510 } });
    expect(skippedFuture).toBe(10);
    // Last year's report seeds every month of this year's plan.
    const lastYear = { ...thisYear, year: 2026, ytdThrough: '2026-12' };
    expect(copyActualsIntoPlan({}, lastYear, ['a'], planMonths(2027), '2027-03').skippedFuture).toBe(0);
    // A future year's report has no month that has finished.
    const next = copyActualsIntoPlan({}, { ...thisYear, year: 2028, ytdThrough: null }, ['a'], ['2027-01'], '2027-03');
    expect(next.draft).toEqual({});
    expect(next.skippedFuture).toBe(1);
  });

  it('drops only the saved cells from the draft, keeping one edited again during the save', () => {
    const draft = withPlanEdits(withPlanEdits({}, 'a', { '2027-01': 600, '2027-02': 700 }), 'b', { '2027-01': null });
    const sent = [
      { budgetCategoryId: 'a', month: '2027-01', amount: 600 },
      { budgetCategoryId: 'a', month: '2027-02', amount: 650 },
      { budgetCategoryId: 'b', month: '2027-01', amount: null },
    ];
    // February was typed again (700) after 650 was sent.
    expect(withoutSaved(draft, sent)).toEqual({ a: { '2027-02': 700 } });
  });

  it('orders a month range either way', () => {
    const months = planMonths(2027);
    expect(monthRange(months, '2027-03', '2027-05')).toEqual(['2027-03', '2027-04', '2027-05']);
    expect(monthRange(months, '2027-05', '2027-03')).toEqual(['2027-03', '2027-04', '2027-05']);
  });
});
