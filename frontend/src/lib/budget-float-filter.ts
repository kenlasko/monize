/**
 * Only what one budget's float counts (Where the Float Went, issue #2922):
 * `categoryId` is one row of its breakdown, a category id or `uncategorized`;
 * absent for every posting the float counts.
 */
export interface BudgetFloatFilter {
  budgetId: string;
  categoryId?: string;
}

/** The float filter as the server names its fields. */
export interface BudgetFloatFields {
  floatBudgetId: string;
  floatCategoryId?: string;
}

/** The float filter's fields as the server reads them; none without one. */
export function budgetFloatParams(filter: BudgetFloatFilter): BudgetFloatFields;
export function budgetFloatParams(
  filter: BudgetFloatFilter | undefined,
): BudgetFloatFields | Record<string, never>;
export function budgetFloatParams(
  filter: BudgetFloatFilter | undefined,
): BudgetFloatFields | Record<string, never> {
  return filter
    ? {
        floatBudgetId: filter.budgetId,
        ...(filter.categoryId ? { floatCategoryId: filter.categoryId } : {}),
      }
    : {};
}
