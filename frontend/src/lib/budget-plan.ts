import { sumMoney } from '@/lib/format';
import type {
  AnnualReportRow,
  Budget,
  BudgetAnnualReport,
  BudgetCategory,
  BudgetPlanCell,
} from '@/types/budget';

/**
 * The annual plan's client arithmetic (docs/specs/budget-monthly-plan.md).
 * The server is the rule: `lineMonthAmount` mirrors the backend's reader
 * (INV-BUDGET-007) for the cells the editor shows, and `budgetPlanEditable` /
 * `linePlanEditable` mirror `budgetTakesMonthlyPlan` and the rolling-line
 * refusal as a hint, so the editor does not offer a write the server refuses.
 */

/** The twelve months of `year`, `YYYY-MM`. */
export function planMonths(year: number): string[] {
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
}

/** The month amounts a line stores, by `YYYY-MM`. */
export function storedMonthAmounts(line: Pick<BudgetCategory, 'monthAmounts'>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of line.monthAmounts ?? []) out[m.month.slice(0, 7)] = Number(m.amount);
  return out;
}

/** The line's plan for `month`: its stored month amount, else its amount. */
export function lineMonthAmount(
  line: Pick<BudgetCategory, 'amount' | 'monthAmounts'>,
  month: string,
): number {
  const stored = (line.monthAmounts ?? []).find((m) => m.month.slice(0, 7) === month.slice(0, 7));
  return stored ? Number(stored.amount) : Number(line.amount);
}

/** Whether the budget takes a monthly plan: Fixed, monthly and not income-linked. */
export function budgetPlanEditable(
  budget: Pick<Budget, 'strategy' | 'incomeLinked' | 'budgetType'>,
): boolean {
  return budget.strategy === 'FIXED' && !budget.incomeLinked && budget.budgetType === 'MONTHLY';
}

/** Whether one line's months can be planned: the budget takes a plan and the line does not roll over. */
export function linePlanEditable(
  budget: Pick<Budget, 'strategy' | 'incomeLinked' | 'budgetType'>,
  line: Pick<BudgetCategory, 'rolloverType'>,
): boolean {
  return budgetPlanEditable(budget) && line.rolloverType === 'NONE';
}

/**
 * The editor's edits: line id -> month -> the month's new amount, or `null`
 * for "plan the line's amount" (the stored month amount cleared). A month not
 * in the draft is as stored.
 */
export type PlanDraft = Readonly<Record<string, Readonly<Record<string, number | null>>>>;

/** The amount a cell shows: the draft's, else the stored plan. */
export function planCellValue(
  line: Pick<BudgetCategory, 'id' | 'amount' | 'monthAmounts'>,
  draft: PlanDraft,
  month: string,
): number {
  const edits = draft[line.id];
  if (edits && month in edits) {
    const edited = edits[month];
    return edited === null ? Number(line.amount) : edited;
  }
  return lineMonthAmount(line, month);
}

/** Whether a cell shows a month amount of its own rather than the line's amount. */
export function planCellIsOwn(
  line: Pick<BudgetCategory, 'id' | 'monthAmounts'>,
  draft: PlanDraft,
  month: string,
): boolean {
  const edits = draft[line.id];
  if (edits && month in edits) return edits[month] !== null;
  return month in storedMonthAmounts(line);
}

/** `draft` with `values` (month -> amount or `null`) set on one line; a new object. */
export function withPlanEdits(
  draft: PlanDraft,
  lineId: string,
  values: Readonly<Record<string, number | null>>,
): PlanDraft {
  return { ...draft, [lineId]: { ...(draft[lineId] ?? {}), ...values } };
}

/**
 * The draft after `saved` was written: each saved cell leaves the draft while
 * it still holds the value that was sent, and a cell edited again since (while
 * the save was in flight) stays, to be saved next.
 */
export function withoutSaved(draft: PlanDraft, saved: readonly BudgetPlanCell[]): PlanDraft {
  const next: Record<string, Record<string, number | null>> = {};
  for (const [lineId, edits] of Object.entries(draft)) next[lineId] = { ...edits };
  for (const cell of saved) {
    const edits = next[cell.budgetCategoryId];
    if (edits && cell.month in edits && edits[cell.month] === cell.amount) {
      delete edits[cell.month];
      if (Object.keys(edits).length === 0) delete next[cell.budgetCategoryId];
    }
  }
  return next;
}

/**
 * The cells to write: each draft cell whose value differs from what the line
 * stores now. An edit back to the stored value, or a clear of a month that
 * stores nothing, sends nothing.
 */
export function planChanges(
  lines: readonly Pick<BudgetCategory, 'id' | 'monthAmounts'>[],
  draft: PlanDraft,
): BudgetPlanCell[] {
  const cells: BudgetPlanCell[] = [];
  for (const line of lines) {
    const edits = draft[line.id];
    if (!edits) continue;
    const stored = storedMonthAmounts(line);
    for (const [month, amount] of Object.entries(edits)) {
      const before = month in stored ? stored[month] : null;
      if (amount === before) continue;
      cells.push({ budgetCategoryId: line.id, month, amount });
    }
  }
  return cells.sort((a, b) =>
    a.budgetCategoryId === b.budgetCategoryId
      ? a.month.localeCompare(b.month)
      : a.budgetCategoryId.localeCompare(b.budgetCategoryId),
  );
}

export interface PlanTotals {
  /** Per line id, the year's plan. */
  lineYear: Record<string, number>;
  income: number[];
  expense: number[];
  net: number[];
  incomeYear: number;
  expenseYear: number;
  netYear: number;
}

/** The plan's totals as the editor shows them, every sum at `decimals` places. */
export function planTotals(
  lines: readonly Pick<BudgetCategory, 'id' | 'amount' | 'monthAmounts' | 'isIncome'>[],
  draft: PlanDraft,
  months: readonly string[],
  decimals: number,
): PlanTotals {
  const lineYear: Record<string, number> = {};
  for (const line of lines) {
    lineYear[line.id] = sumMoney(
      months.map((m) => planCellValue(line, draft, m)),
      decimals,
    );
  }
  const side = (income: boolean) =>
    months.map((m) =>
      sumMoney(
        lines.filter((l) => l.isIncome === income).map((l) => planCellValue(l, draft, m)),
        decimals,
      ),
    );
  const income = side(true);
  const expense = side(false);
  const net = months.map((_, i) => sumMoney([income[i], -expense[i]], decimals));
  return {
    lineYear,
    income,
    expense,
    net,
    incomeYear: sumMoney(income, decimals),
    expenseYear: sumMoney(expense, decimals),
    netYear: sumMoney(net, decimals),
  };
}

/** Every line row of an annual report, nested ones included, by budget line id. */
export function annualReportLines(report: BudgetAnnualReport): Map<string, AnnualReportRow> {
  const out = new Map<string, AnnualReportRow>();
  const walk = (rows: readonly AnnualReportRow[]) => {
    for (const row of rows) {
      // A group's own line is listed among its children as a line row.
      if (row.kind === 'line' && row.budgetCategoryId) out.set(row.budgetCategoryId, row);
      walk(row.children);
    }
  };
  walk(report.income.rows);
  walk(report.expense.rows);
  return out;
}

export interface CopiedActuals {
  draft: PlanDraft;
  /** Cells left as they were because the actual is unknown (a missing rate). */
  skippedUnknown: number;
  /** Months left as they were because the report's month has not happened yet. */
  skippedFuture: number;
}

/**
 * The report's actuals copied into the plan (spec section 2, decision 7):
 * for each of `lineIds`, each of `months` (this plan's `YYYY-MM`) takes the
 * actual of the report's month with the same number, so last year's report
 * seeds this year's plan. An unknown actual is never copied, and neither is
 * a month that has not finished by `currentMonth` (`YYYY-MM`): nothing, or
 * only part of the month, has happened in it, so its figure is not the
 * month's actual and copying it would wipe or cut the month's plan. A
 * negative actual (refunds over spending) plans zero, since a plan is never
 * below zero.
 */
export function copyActualsIntoPlan(
  draft: PlanDraft,
  report: BudgetAnnualReport,
  lineIds: readonly string[],
  months: readonly string[],
  currentMonth: string,
): CopiedActuals {
  const rows = annualReportLines(report);
  // Whether the report's month with this one's number has finished.
  const finished = (month: string) => `${report.year}-${month.slice(5, 7)}` < currentMonth;
  const future = months.filter((month) => !finished(month));
  const happened = months.filter(finished);
  let next = draft;
  let skippedUnknown = 0;
  for (const lineId of lineIds) {
    const row = rows.get(lineId);
    if (!row) continue;
    const values: Record<string, number | null> = {};
    for (const month of happened) {
      const cell = row.months[Number(month.slice(5, 7)) - 1];
      if (!cell) continue;
      if (cell.actual === null) {
        skippedUnknown += 1;
        continue;
      }
      values[month] = Math.max(0, cell.actual);
    }
    if (Object.keys(values).length > 0) next = withPlanEdits(next, lineId, values);
  }
  return { draft: next, skippedUnknown, skippedFuture: future.length };
}

/** The months from `from` to `to` (both `YYYY-MM` of one year), in order. */
export function monthRange(months: readonly string[], from: string, to: string): string[] {
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  return months.filter((m) => m >= lo && m <= hi);
}
