import { BudgetCategory } from "./entities/budget-category.entity";

/**
 * A budget line's plan for one calendar month (INV-BUDGET-007,
 * docs/specs/budget-monthly-plan.md): its month amount when one is stored,
 * else its own `amount`. Every surface that reads a line's plan for a month
 * reads it here, through `resolveBudgetLineBudgeted` / `openingLineBudgeted`
 * or directly; the caller decides first whether the line's amount is a
 * percentage of income (an income-linked budget's expense line), which no
 * month amount replaces.
 */
export type LineMonthPlanInput = Pick<BudgetCategory, "amount"> &
  Partial<Pick<BudgetCategory, "monthAmounts">>;

/** `YYYY-MM` of a `YYYY-MM-DD` date or of a `YYYY-MM` key. */
export function monthKeyOf(date: string): string {
  return date.slice(0, 7);
}

/** The line's plan for `monthKey` (`YYYY-MM`, or any date in the month). */
export function lineMonthAmount(
  line: LineMonthPlanInput,
  monthKey: string,
): number {
  if (!line.monthAmounts?.length) return Number(line.amount);
  const key = monthKeyOf(monthKey);
  const stored = line.monthAmounts.find((m) => monthKeyOf(m.month) === key);
  return stored ? Number(stored.amount) : Number(line.amount);
}

/** Whether the line has any month amount of its own. */
export function hasMonthAmounts(line: LineMonthPlanInput): boolean {
  return (line.monthAmounts?.length ?? 0) > 0;
}

/**
 * The line's plan over `startDate`..`endDate` (inclusive): each month's plan
 * weighted by the share of that month's days the window covers, the
 * weighting `windowMonthFraction` gives a flat monthly amount. Unrounded; the
 * caller converts and rounds once.
 */
export function linePlanOverWindow(
  line: LineMonthPlanInput,
  startDate: string,
  endDate: string,
): number {
  const [startYear, startMonth, startDay] = startDate.split("-").map(Number);
  const [endYear, endMonth, endDay] = endDate.split("-").map(Number);
  let total = 0;
  for (
    let year = startYear, month = startMonth;
    year < endYear || (year === endYear && month <= endMonth);
    month === 12 ? ((month = 1), year++) : month++
  ) {
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const first = year === startYear && month === startMonth ? startDay : 1;
    const last = year === endYear && month === endMonth ? endDay : daysInMonth;
    const key = `${year}-${String(month).padStart(2, "0")}`;
    total += (lineMonthAmount(line, key) * (last - first + 1)) / daysInMonth;
  }
  return total;
}

/**
 * The line's stored plan for `monthKey` on `budget`: `lineMonthAmount`, except
 * an income-linked budget's expense line, whose `amount` is a percentage that
 * no month amount replaces (spec section 4) and which a caller without the
 * month's income reads as it always has.
 */
export function linePlanForMonth(
  budget: { incomeLinked: boolean },
  line: LineMonthPlanInput & Pick<BudgetCategory, "isIncome">,
  monthKey: string,
): number {
  return budget.incomeLinked && !line.isIncome
    ? Number(line.amount)
    : lineMonthAmount(line, monthKey);
}
