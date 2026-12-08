/**
 * Only what one budget's float counts (Where the Float Went, issue #2922):
 * `categoryId` is one row of its breakdown, a category id or `uncategorized`;
 * absent for every posting the float counts.
 */
export interface BudgetFloatFilter {
  budgetId: string;
  categoryId?: string;
}

/** The float filter's query parameters, as the server reads them. */
export function budgetFloatParams(filter: BudgetFloatFilter | undefined) {
  return filter
    ? {
        floatBudgetId: filter.budgetId,
        ...(filter.categoryId ? { floatCategoryId: filter.categoryId } : {}),
      }
    : {};
}
