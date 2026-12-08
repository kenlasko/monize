import { entryDecimalPlaces, roundMoney, sumMoney } from '@/lib/format';
import type { ApplyBudgetCategoryData, GenerateBudgetResponse } from '@/types/budget';

type Analysis = Pick<GenerateBudgetResponse, 'categories' | 'rollups' | 'uncategorizedOutflows'>;

/**
 * The wizard's suggested float amount (docs/specs/budget-float-line.md
 * section 8): the mean monthly spending over the analysis window in the
 * Expense categories no selected line claims, net of their refunds as the
 * float nets them (`netAverage`), plus the uncategorized outflows; never
 * below zero. A selected line that includes its subcategories claims every
 * analysed category below it, as the budget will count them on it.
 *
 * `null` when there is no history to suggest from: no analysis, or one the
 * person skipped (its response carries no uncategorized history).
 */
export function suggestedFloatAmount(
  analysis: Analysis | null,
  selected: ReadonlyMap<string, ApplyBudgetCategoryData>,
  currencyCode: string,
): number | null {
  const uncategorized = analysis?.uncategorizedOutflows;
  if (!analysis || !uncategorized) return null;
  const claimed = new Set(selected.keys());
  for (const rollup of analysis.rollups ?? []) {
    if (selected.get(rollup.categoryId)?.includeSubcategories !== true) continue;
    for (const id of rollup.subcategoryIds) claimed.add(id);
  }
  const unclaimed = analysis.categories
    .filter((c) => c.categoryType === 'expense' && !c.isIncome && !claimed.has(c.categoryId))
    .map((c) => c.netAverage ?? c.average);
  const places = entryDecimalPlaces(currencyCode);
  return Math.max(0, roundMoney(sumMoney([...unclaimed, uncategorized.average]), places));
}

/**
 * `amount` as a float on an income-linked budget: a percentage of the base
 * income, at two places, as the wizard converts every line. `null` with no
 * income to take a percentage of.
 */
export function floatAmountAsPercent(amount: number, baseIncome: number | null): number | null {
  if (baseIncome === null || baseIncome <= 0) return null;
  return Math.round((amount / baseIncome) * 10000) / 100;
}
