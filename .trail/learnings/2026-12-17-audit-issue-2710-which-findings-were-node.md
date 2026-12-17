---
title: "Audit issue 2710: which findings were already fixed, and what the budget fixes chose"
author: Node
date: 2026-12-17
branch: claude/issue-2710
cost: { minutes: 14, tokens: 198053 }
id: l-e7dfd3fe
scope: repo
status: active
src: agent
touches:
  - backend/src/budgets/budget-generator.service.spec.ts
  - backend/src/budgets/budget-generator.service.ts
  - backend/test/integration/budget-float-line.integration.spec.ts
  - database/migrations/20261217211528_budget_categories_unique_category.sql
  - database/schema.sql
  - docs/system-invariants.md
---

## Decided
- Splits (a) prices/replay (M-24, M-5, M-11, L-6, L-15) and (b) reports (L-7, L-8, M-25) were merged as PRs #2831 and #2838. M-20 (liability abs rule) was resolved by issue #2955: every surface splits by `isOwedBalance` (a liability in credit is an asset), so the server and Account Balances agree.
- M-21: the budget generator nets each category's outflows and inflows month by month by its type (Expense: out - in; Income: in - out; Transfer: outgoing only). Only Income categories feed `estimatedMonthlyIncome`; a suggestion is never below zero, and the wizard skips an expense suggestion of 0.
- M-10: migration keeps the oldest line (created_at NULLS LAST, id) per (budget_id, category_id), deletes the rest (period rows and month amounts cascade), then adds the partial unique index `uq_budget_categories_budget_category WHERE category_id IS NOT NULL`. The apply path refuses a repeated category before any write.

## Watch out
- A backup taken before the M-10 migration that holds duplicate lines will fail to restore on the unique index; nothing in the restore de-duplicates.
- L-22 (Monthly Comparison: Income vs Expenses splits uncategorized rows by sign per row, Spending by Category nets the Uncategorized bucket) and M-14 (`budgetType` ANNUAL/PAY_PERIOD and QUARTERLY/ANNUAL rollover ignored by periods, alerts and rollover) need the maintainer's rule.

In the code: backend/src/budgets/budget-generator.service.ts (`netCategoryHistories`), database/migrations/20261217211528_budget_categories_unique_category.sql
