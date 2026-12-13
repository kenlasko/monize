import { taggedBalance } from './tagged-balance';
import { findFundingBucket, fundingCompleteness, mergeCompleteness } from './tagged-funding';
import type {
  IncomeVsExpensesResponse,
  MonthlyCategoryBreakdownResponse,
} from '@/types/built-in-reports';

export interface MonthlyFundsColumn {
  /** The column key: `YYYY-MM`, or `YYYY` in a yearly summary. */
  month: string;
  /** False when the funding answer has no row for the month: every figure is unknown. */
  known: boolean;
  income: number | null;
  taggedInflows: number | null;
  expenses: number | null;
  taggedOutflows: number | null;
  balance: number | null;
  balancePercent: number | null;
}

/**
 * The report's own expenses per column (money out positive) and the gaps behind
 * them: the figure the Expenses row reads in place of the funding answer's
 * while the table carries a tag filter (spec section 11.5.1).
 */
export interface MonthlySpent {
  valuesByMonth: Record<string, number>;
  missingCurrencies: string[];
  excludedCount: number;
}

/** The breakdown table's own expenses and gaps, as the Balance block reads them. */
export function spentFromBreakdown(response: MonthlyCategoryBreakdownResponse): MonthlySpent {
  return {
    valuesByMonth: response.summary.expenses.valuesByMonth,
    missingCurrencies: response.missingCurrencies,
    excludedCount: response.excludedCount,
  };
}

export interface MonthlyFundsSummary {
  columns: MonthlyFundsColumn[];
  /** Any shown month moved tagged money out: only then is the row worth a line. */
  showOutflows: boolean;
  /** False when a missing rate left a figure out: Balance is a subtotal. */
  complete: boolean;
  missingCurrencies: string[];
}

/**
 * The per-month Balance block under the Monthly Breakdown table
 * (`docs/specs/report-tag-key-breakdown.md` section 11.5), from the Income vs
 * Expenses answer for the same window, asked for in the table's own period
 * (`bucket` month or year). Every figure is the server's: each period's
 * income, expenses and tagged flows, and its Balance and Balance %, which the
 * server folds from the four aggregates before it reads them. Built here from
 * the four readings, or a year from its twelve months' readings, a Balance sat
 * a unit off (issue #2413); a backend that predates the server's Balance gets
 * `taggedBalance` over the readings. A column the answer does not cover is
 * unknown, never 0; a period the chosen bucket has no row for had no tagged
 * transfer, which is a known zero. Under a gap (a missing rate) Balance is a
 * subtotal and Balance % is withheld.
 *
 * With `spent` (section 11.5.1) the Expenses row is the table's own, filtered
 * figure, as Spending by Category's "spent" is (the server lists every column
 * of the window, an empty one as 0; one it does not list is unknown); Balance and Balance % are then `taggedBalance` over the four amounts, since
 * the server's per-period Balance subtracts every expense. A gap in `spent`
 * makes Balance a subtotal as a funding gap does.
 */
export function monthlyFundsSummary(
  response: IncomeVsExpensesResponse,
  tagValue: string,
  months: readonly string[],
  spent?: MonthlySpent,
): MonthlyFundsSummary {
  const bucket = findFundingBucket(response, tagValue);
  const funding = fundingCompleteness(response, tagValue);
  const gaps = spent ? mergeCompleteness(funding, spent) : funding;
  const complete = funding.complete && gaps.missingCurrencies.length === 0 && gaps.excludedCount === 0;
  const { missingCurrencies } = gaps;

  const flowsByKey = new Map((bucket?.data ?? []).map((d) => [d.period, d]));
  const itemsByKey = new Map(response.data.map((d) => [d.period, d]));

  const columns = months.map<MonthlyFundsColumn>((month) => {
    const item = itemsByKey.get(month);
    if (!item) {
      return {
        month,
        known: false,
        income: null,
        taggedInflows: null,
        expenses: null,
        taggedOutflows: null,
        balance: null,
        balancePercent: null,
      };
    }
    const flows = flowsByKey.get(month);
    const taggedInflows = flows?.taggedInflows ?? 0;
    const taggedOutflows = flows?.taggedOutflows ?? 0;
    // The server fills every column it lists; a column it did not list is unknown.
    const expenses = spent ? (spent.valuesByMonth[month] ?? null) : item.expenses;
    // The server's Balance subtracts every expense: not the filtered table's.
    const served = !spent && flows?.balance !== undefined;
    const fallback = taggedBalance({
      income: item.income,
      expenses,
      taggedInflows,
      taggedOutflows,
    });
    const balance = served ? flows.balance! : fallback.balance;
    const balancePercent = served ? (flows.balancePercent ?? null) : fallback.balancePercent;
    return {
      month,
      known: true,
      income: item.income,
      taggedInflows,
      expenses,
      taggedOutflows,
      balance,
      balancePercent: complete ? balancePercent : null,
    };
  });

  return {
    columns,
    showOutflows: columns.some((c) => c.taggedOutflows !== null && c.taggedOutflows !== 0),
    complete,
    missingCurrencies,
  };
}
