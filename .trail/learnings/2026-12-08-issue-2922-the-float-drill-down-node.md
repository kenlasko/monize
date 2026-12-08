---
title: "Issue #2922: the float drill-down as a server-side register filter"
author: Node
date: 2026-12-08
branch: claude/issue-2922
cost: { minutes: 71, tokens: 631626 }
touches:
  - backend/src/budgets/budget-generator.service.spec.ts
  - backend/src/budgets/budget-generator.service.ts
  - backend/src/transactions/dto/bulk-update.dto.spec.ts
  - backend/src/transactions/dto/bulk-update.dto.ts
  - backend/src/transactions/transaction-analytics.service.ts
  - docs/specs/budget-float-line.md
  - frontend/src/components/budgets/utils/wizard-float.test.ts
  - frontend/src/components/budgets/utils/wizard-float.ts
  - frontend/src/types/budget.ts
  - website/docs/budgets.html
---

## Decided
- The float drill-down is a server-side register filter, not a category filter: `floatBudgetId` + `floatCategoryId` (uuid or `uncategorized`), resolved once by `resolveFloatRegisterScope` and applied as `floatRegisterPostingSql(t, s, scope, prefix)` (backend/src/budgets/budget-float-register.ts) on the listing, `buildFilteredIdsSubquery`, `computeSplitAwareSum`, the export, `getMonthlyTotals` and the bulk `applyFilters`. It follows `reportSide`'s threading: `RegisterRowFilters.budgetFloat` is a required member, and the owner ledger only (no joint scope).
- The category is matched exactly, never `getAllCategoryIdsWithChildren`: each subcategory has its own breakdown row.
- The float's rule is written once: `floatWholeUncategorizedSql`, `floatSplitUncategorizedSql`, `floatClaimedCategoryIds` serve readFloatRows, the register filter, the category status and the wizard history.
- Bulk recategorization under the filter rewrites only the float's split lines: `floatFilter` on BulkUpdateDto (both modes), turned into a `{ splitIds }` restriction BEFORE Step 3 writes (a VOID set in the same run would hide the lines).
- Wizard suggestion uses `netAverage` (outflow history minus the income query's inflow history per Expense category).

## Tried and ruled out
- Passing `categoryFilterIds: [floatCategoryId]` for the bulk restriction: it is descendant-expanded and cannot express uncategorized lines.
- Putting `BudgetFloatFilter`/`budgetFloatParams` in `@/lib/transactions`: the transactions page test mocks that module wholesale; it lives in `@/lib/budget-float-filter`.

## Watch out
- Positional `findAll` args: the controller spec asserts exact arity; a new trailing arg shifts `lastCall[length - n]` checks.
- `src/**/*.spec.ts` is in the src `tsc`: `.at()` is not in its lib, and a jest mock passed as `Pick<EntityManager, "query">` needs a cast.
- Investment charge postings and brokerage-sleeve rows count on the float but are never register rows; documented, not fixed.
- The register routes allow delegates and `@DelegateRequiresSection` guards only the budget routes, so a filter that reads a budget needs its own section check (`assertFloatFilterAllowed` in the transactions controller), before the budget is read.
- The docker daemon here crashes building two images at once; rebuild one at a time.
