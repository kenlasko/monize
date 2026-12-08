import type { BudgetCategory } from '@/types/budget';

type BudgetLine = Pick<
  BudgetCategory,
  'isTransfer' | 'isIncome' | 'transferAccount' | 'category' | 'isFloat'
>;

/**
 * The display name of a budget line: a transfer income line reads "Transfers
 * from <account>" (issue #2141), a savings transfer its account, the float line
 * its translated name, a category "Parent: Child". `labels` carries the
 * translated copy, so the helper stays free of a translation hook.
 */
export function budgetLineName(
  line: BudgetLine,
  labels: { transfersFrom: (name: string) => string; unknown: string; float: string },
): string {
  if (line.isFloat === true) return labels.float;
  if (line.isTransfer && line.transferAccount) {
    return line.isIncome
      ? labels.transfersFrom(line.transferAccount.name)
      : line.transferAccount.name;
  }
  if (!line.category) return labels.unknown;
  const { name, parent } = line.category;
  return parent ? `${parent.name}: ${name}` : name;
}

/**
 * Lines with the float line under its translated name: the server names it
 * in English and flags it `isFloat`, as it names a category line by its
 * category. Every other row is returned as it came. Used on every shape that
 * carries a line's name (the summary, the dashboard widget, the health score).
 */
export function withFloatLineName<T extends { categoryName: string; isFloat?: boolean }>(
  lines: readonly T[],
  floatName: string,
): T[] {
  return lines.map((line) =>
    line.isFloat === true ? { ...line, categoryName: floatName } : line,
  );
}
