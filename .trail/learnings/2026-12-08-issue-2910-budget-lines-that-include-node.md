---
title: "Issue #2910: budget lines that include their subcategories, built"
author: Node
date: 2026-12-08
branch: claude/issue-2910
cost: { minutes: 78, tokens: 526632 }
touches:
  - backend/src/budgets/budgets.service.spec.ts
  - backend/src/budgets/budgets.service.ts
  - docs/specs/budget-subcategory-rollup.md
  - backend/src/reports/reports.service.spec.ts
  - backend/src/reports/reports.service.ts
  - "frontend/src/app/budgets/[id]/edit/page.tsx"
  - frontend/src/components/budgets/AddCategoryLineForm.test.tsx
  - frontend/src/components/budgets/AddCategoryLineForm.tsx
  - frontend/src/i18n/messages/de/budgets.json
  - frontend/src/i18n/messages/en/budgets.json
---

## Decided
- Per-line `budget_categories.include_subcategories` (default false). A row counts on ONE line: its own category's, else the nearest ancestor whose line rolls up (`budgetCategoryOwners`, backend/src/budgets/budget-category-rollup.util.ts, INV-BUDGET-004). Spec: docs/specs/budget-subcategory-rollup.md.
- Done once in `queryCategorySpendingBuckets`: owners decided over the budget's WHOLE lines (read in the same `FROM budgets` query as transfer_category_ids), filter widened to owned descendants, rows re-keyed before folding. Every budget surface reads it from there.
- Surfaces outside that read that needed their own fix: `getCategoryBudgetStatus` (register dot, category widget; returns lineCategoryId/lineCategoryName), the custom report Budget Variance (`foldOwnedCategoryRows`, backend/src/reports/budget-variance-rollup.ts), the LLM status (`categoriesIncludingSubcategories`).
- Wizard: analysis returns `rollups` (summed monthly history per parent); frontend `wizardCategoryRows`/`foldCategory`/`unfoldCategory` (components/budgets/utils/wizard-rollups.ts) used by categories, strategy and review steps.

## Tried and ruled out
- Locking the budget row FOR UPDATE then the OPEN period: deadlocks with a close (close holds the period, its INSERT of the next period takes FOR KEY SHARE on budgets). Use `for_no_key_update` on the budget row.
- A single locking read of the OPEN period: under READ COMMITTED a read that waited out a close sees the old row CLOSED and cannot see the new period; `lockOpenPeriod` reads twice.

## Watch out
- `addCategory` had no open-period row before; the close only backfills rolling expense lines. `openingLineBudgeted` is now shared with period creation.
- closePeriod reads budget lines BEFORE locking the period: a line committed during a close is frozen at 0 (pre-existing gap, reported).
- Custom report category filters are NOT widened to descendants; a roll-up line the filter does not fully cover is left unbudgeted.
- Frontend `linkified-description.guard.test.ts` fails on main (InvestmentReportColumnChooser), unrelated.
