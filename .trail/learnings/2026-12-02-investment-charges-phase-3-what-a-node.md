---
title: "Investment charges phase 3: what a category delete does to charge lines (decided on #2657)"
author: Node
date: 2026-12-02
branch: claude/issue-2657
cost: { minutes: 29, tokens: 612081 }
touches:
  - backend/src/securities/investment-charge-lines.ts
  - backend/src/categories/categories.service.spec.ts
  - backend/src/categories/categories.service.ts
  - backend/src/common/investment-category-postings.ts
  - backend/src/transactions/transaction-analytics.service.spec.ts
  - backend/src/transactions/transaction-analytics.service.ts
  - backend/test/integration/investment-charges.integration.spec.ts
  - backend/src/categories/category-detail.service.ts
  - backend/src/import/mny/writers/write-investments.ts
  - backend/src/reports/reports.service.spec.ts
---

## Decided
- Ken on #2657: a plain category delete clears a charge line's category and a distribution's income category; a delete or reassign with a target moves them, a line only to an Expense category and a distribution only to an Income one, and refuses a target of the other type before anything moves (errors.categories.reassignChargesNeedExpense / reassignIncomeNeedsIncome).
- Both paths go through `moveInvestmentCategories` (backend/src/securities/investment-charge-lines.ts, the one file allowed to write the lines table) and record the ids in `MovedCategoryRows.investmentCharges` / `investmentIncome`, so the undo and redo move them back and again. The plain delete clears them itself instead of leaving it to ON DELETE SET NULL, which recorded nothing to restore.
- `getUsage` counts them in both `count` and `movableCount`, so the delete dialog offers a target for a category only investment rows use.
- The investment report's Commissions column and the security detail's Fees row read "Fees and taxes", value unchanged (spec section 13); the issue's separate fee/tax columns and by-category investment breakdowns were not built (spec wins).

## Watch out
- A comment in src/ naming a SQL function from schema.sql (even `assert_category_has_type`) fails required-db-functions.spec.ts.
- A read of investment_transactions needs an "includes VOID" comment or a status filter within a few lines, or investment-void-classification.guard.spec.ts fails.
