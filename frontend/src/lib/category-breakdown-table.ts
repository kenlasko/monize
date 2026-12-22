/**
 * The Monthly & Yearly Breakdown's table as its renderers read it: the rows,
 * sections and group figures the report builds from the server's answer. The
 * screen and the PDF both draw this one model.
 */

export interface BreakdownRow {
  categoryId: string | null;
  displayName: string;
  isIncome: boolean;
  values: Record<string, number>;
  total: number;
  avg: number;
  nonZeroAvg: number;
  nonZeroCount: number;
}

export interface BreakdownSection {
  title: string;
  paletteClass: string;
  rows: BreakdownRow[];
  subtotals: Record<string, number>;
  subtotalSum: number;
  subtotalAvg: number;
  allCategoryIds: string[];
  isIncome: boolean;
  isOther: boolean;
  /**
   * A top-level category with no subcategories in the report: drawn as one
   * line beside the parent sections rather than as a header, a row and a
   * subtotal that would all repeat the same name and figures.
   */
  isStandalone: boolean;
}

export interface BreakdownTransferRow {
  /** Unique within the group. */
  key: string;
  /** The account a per-account row drills into; null on a category row. */
  accountId: string | null;
  /** The Transfer categories a category row drills into; null on an account row. */
  categoryIds: string[] | null;
  direction: 'from' | 'to';
  displayName: string;
  /** How far a category row sits under its parent's roll-up. */
  depth: number;
  isSubtotal: boolean;
  values: Record<string, number>;
  total: number;
  avg: number;
}

/** The figures of the table, every one the server's. `months` holds the column keys. */
export interface BreakdownTableModel {
  months: string[];
  sections: BreakdownSection[];
  incomeSections: BreakdownSection[];
  expenseSections: BreakdownSection[];
  transfers: {
    rows: BreakdownTransferRow[];
    monthly: Record<string, number>;
    totalSum: number;
    totalAvg: number;
  };
  hasTransfers: boolean;
  monthlyIncome: Record<string, number>;
  totalIncomeSum: number;
  totalIncomeAvg: number;
  monthlyExpenses: Record<string, number>;
  totalExpensesSum: number;
  totalExpensesAvg: number;
  monthlyBalance: Record<string, number>;
  balanceSum: number;
  balanceAvg: number;
  monthlyOverall: Record<string, number>;
  overallSum: number;
  overallAvg: number;
}

/** The three top-level groups a reader can fold down to their total row. */
export type BreakdownGroupId = 'income' | 'expense' | 'transfer';

// Deviation thresholds (fraction of the non-zero average) mirroring yaffa.
const DEVIATION_LEVEL_1 = 0.05;
const DEVIATION_LEVEL_2 = 0.1;
const DEVIATION_LEVEL_3 = 0.15;

// Minimum non-zero months before deviation highlighting kicks in.
const MIN_NON_ZERO_FOR_DEVIATION = 3;

/** "high" is shaded red and "low" green, stronger with the level. */
export type DeviationLevel = `${'high' | 'low'}-${1 | 2 | 3}`;

/** How far a cell sits from its row's usual month; null when it is not marked. */
export function deviationLevel(
  value: number,
  avg: number,
  nonZeroCount: number,
  isIncome: boolean,
): DeviationLevel | null {
  if (nonZeroCount < MIN_NON_ZERO_FOR_DEVIATION || value === 0 || avg === 0) {
    return null;
  }
  const deviation = (value - avg) / avg;
  // For expenses, above average is bad (red); for income, above is good (green).
  const above = isIncome ? 'low' : 'high';
  const below = isIncome ? 'high' : 'low';

  if (deviation > DEVIATION_LEVEL_3) return `${above}-3`;
  if (deviation > DEVIATION_LEVEL_2) return `${above}-2`;
  if (deviation > DEVIATION_LEVEL_1) return `${above}-1`;
  if (deviation < -DEVIATION_LEVEL_3) return `${below}-3`;
  if (deviation < -DEVIATION_LEVEL_2) return `${below}-2`;
  if (deviation < -DEVIATION_LEVEL_1) return `${below}-1`;
  return null;
}
