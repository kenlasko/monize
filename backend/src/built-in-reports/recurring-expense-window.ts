import { addMonthsClamped } from "../common/recurrence";
import { formatDateYMDLocal, localDateForColumn } from "../common/date-utils";
import type {
  RecurringExpenseFrequency,
  RecurringExpenseRange,
} from "./dto/recurring-expenses.dto";

/**
 * The Recurring Expenses report's window (getRecurringExpenses in
 * tax-recurring-reports.service.ts): where a range starts, how many months
 * its estimate is spread over, and the frequency a payee's payments read as.
 */

/** Months each bounded recurring-expense window looks back. */
const RECURRING_RANGE_MONTHS: Record<
  Exclude<RecurringExpenseRange, "all">,
  number
> = {
  "6m": 6,
  "1y": 12,
  "2y": 24,
  "5y": 60,
};

/**
 * Payments per six months for each frequency label. The thresholds were set
 * for the original six-month window; a wider window scales them by its length,
 * so a monthly bill reads MONTHLY over five years too rather than WEEKLY.
 */
const FREQUENCY_PER_SIX_MONTHS: ReadonlyArray<
  [number, RecurringExpenseFrequency]
> = [
  [24, "WEEKLY"],
  [12, "BIWEEKLY"],
  [5, "MONTHLY"],
  [3, "OCCASIONAL"],
];

export function classifyFrequency(
  occurrences: number,
  monthCount: number,
): RecurringExpenseFrequency {
  for (const [perSixMonths, frequency] of FREQUENCY_PER_SIX_MONTHS) {
    // occurrences / monthCount >= perSixMonths / 6, in integers.
    if (occurrences * 6 >= perSixMonths * monthCount) return frequency;
  }
  return "IRREGULAR";
}

const DAYS_PER_MONTH = 365.25 / 12;

/** Months from one YYYY-MM-DD date to another, to the nearest month, at least 1. */
function monthsBetween(startYmd: string, endYmd: string): number {
  const toUtc = (ymd: string) => {
    const [y, m, d] = ymd.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const days = (toUtc(endYmd) - toUtc(startYmd)) / 86_400_000;
  return Math.max(1, Math.round(days / DAYS_PER_MONTH));
}

/**
 * The first day of `range`'s window ending on `endDate`, or `null` for `all`,
 * which has no lower bound.
 */
export function recurringWindowStart(
  range: RecurringExpenseRange,
  endDate: string,
): string | null {
  if (range === "all") return null;
  return formatDateYMDLocal(
    localDateForColumn(
      addMonthsClamped(endDate, -RECURRING_RANGE_MONTHS[range]),
    ),
  );
}

/**
 * The months the estimate is spread over: the months the window actually
 * holds. A preset never claims more months than the user's spending history
 * has (five years over eight months of data would understate it sevenfold),
 * and `all` spans exactly that history; at least one.
 */
export function recurringMonthCount(
  range: RecurringExpenseRange,
  historyStart: string | null,
  endDate: string,
): number {
  const historyMonths =
    historyStart !== null ? monthsBetween(historyStart, endDate) : null;
  if (range === "all") return historyMonths ?? 1;
  return Math.min(
    RECURRING_RANGE_MONTHS[range],
    historyMonths ?? RECURRING_RANGE_MONTHS[range],
  );
}
