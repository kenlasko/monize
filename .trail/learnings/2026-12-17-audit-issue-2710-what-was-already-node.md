---
title: "Audit issue 2710: what was already fixed, and the rules the budget and report fixes chose"
author: Node
date: 2026-12-17
branch: claude/issue-2710
cost: { minutes: 66, tokens: 348029 }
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
Under #2710 L-22, an uncategorized posting counts as spending only when money went out. Spending by Category, the spending anomalies and the assistant/MCP period comparison (direction "expenses") all read the same rule. Income vs Expenses files an uncategorized inflow as income.

## Tried and ruled out
- A data migration rescaling existing annual budgets' line amounts: nothing records whether a person typed a yearly or a monthly figure, so any rescale guesses. Left as is; the close of a fixed budget restates every line and the header at the live rule instead.
- Changing custom report cells for L-22: a grouped "Expenses only" custom report resolves to Both + Expense category type, which already leaves uncategorized rows out (spec #2404).
Finding every reader by grepping `isNetSpending` / `NET_SPEND_AMOUNT`: it missed the assistant/MCP period comparison, which nets through its own query builder and only applies `isNetSpending` to groups after the sums are taken. A reviewer caught it.

## Watch out
- Existing annual budgets made with the wizard before this change hold monthly figures and now plan a twelfth of them; the person has to re-enter yearly amounts.
- Calendar boundaries for rollover expiry, whatever the budget's start date.

In the code: backend/src/budgets/budget-month-plan.util.ts, backend/src/budgets/budget-rollover.util.ts (`rolloverExpiresAtCloseOf`), backend/src/backup/restore-budget-lines.ts, backend/src/built-in-reports/spending-reports.service.ts
- The anomaly report returns nothing until there are at least 10 outflows. A spike test needs ten small outflows, or it passes vacuously or fails for the wrong reason.
- The amount on an Annual or Pay Period budget is per year or per pay period. The line and float dialogs say so, except next to a percentage of income, which is not scaled.

In the code:
- backend/src/transactions/transaction-analytics.service.ts getComparisonPeriodData: `(SPLIT_CATEGORY_ID IS NOT NULL OR SPLIT_AMOUNT < 0)` on the expenses direction
- UNCATEGORIZED_OUTFLOW in backend/src/built-in-reports/spending-reports.service.ts
- frontend/src/components/budgets/BudgetAmountPeriodNote.tsx
