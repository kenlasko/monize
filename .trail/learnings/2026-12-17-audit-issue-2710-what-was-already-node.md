---
title: "Audit issue 2710: what was already fixed, and the rules the budget and report fixes chose"
author: Node
date: 2026-12-17
branch: claude/issue-2710
cost: { minutes: 57, tokens: 229059 }
id: l-02c9da0d
scope: repo
status: active
replaces: l-e7dfd3fe
src: agent
touches:
  - backend/src/ai/trivia/trivia-daily.loader.ts
  - backend/src/backup/backup-restore.service.ts
  - backend/src/backup/restore-budget-lines.spec.ts
  - backend/src/backup/restore-budget-lines.ts
  - backend/src/backup/restore-references.ts
  - backend/src/budgets/budget-month-plan.util.spec.ts
  - backend/src/budgets/budget-month-plan.util.ts
  - backend/src/budgets/budget-period.service.ts
  - backend/src/reports/reports.service.ts
  - backend/test/integration/budget-period-close.integration.spec.ts
---

## Decided
- Splits (a) prices/replay and (b) reports were merged as PRs #2831 and #2838; M-20 was resolved by #2955 (`isOwedBalance` on every surface).
- M-21: the budget generator nets each category's two directions per month by its type; only Income categories estimate income; a suggestion is never below zero.
- M-10: the migration keeps the oldest line per (budget_id, category_id) and adds a partial unique index; a restore of an older file does the same before writing (dropped lines' period rows and month amounts go with them, their notifications are re-pointed at the kept line).
- L-22 (Ken, 2026-12-17): an uncategorized posting is spending only when money went out (`UNCATEGORIZED_OUTFLOW`), as Income vs Expenses and the float read it.
- M-14 (Ken, 2026-12-17): periods stay calendar months; a line's or AMOUNT bucket target's amount is per budget period and each month plans its share (`monthShareOfBudgetAmount`: annual /12, pay period x periods-per-year /12, an unknown pay frequency monthly). QUARTERLY and ANNUAL rollover expire at calendar quarter and year ends. The wizard's monthly suggestions are saved x12 on an annual budget.

## Tried and ruled out
- A data migration rescaling existing annual budgets' line amounts: nothing records whether a person typed a yearly or a monthly figure, so any rescale guesses. Left as is; the close of a fixed budget restates every line and the header at the live rule instead.
- Changing custom report cells for L-22: a grouped "Expenses only" custom report resolves to Both + Expense category type, which already leaves uncategorized rows out (spec #2404).

## Watch out
- Existing annual budgets made with the wizard before this change hold monthly figures and now plan a twelfth of them; the person has to re-enter yearly amounts.
- Calendar boundaries for rollover expiry, whatever the budget's start date.

In the code: backend/src/budgets/budget-month-plan.util.ts, backend/src/budgets/budget-rollover.util.ts (`rolloverExpiresAtCloseOf`), backend/src/backup/restore-budget-lines.ts, backend/src/built-in-reports/spending-reports.service.ts
