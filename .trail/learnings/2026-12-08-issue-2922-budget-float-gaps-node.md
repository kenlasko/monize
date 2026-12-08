---
title: "Issue #2922: budget float gaps (asset revaluations, transactions status, wizard suggestion, screenshots)"
author: Node
date: 2026-12-08
branch: claude/issue-2922
cost: { minutes: 150, tokens: 900000 }
touches:
  - backend/src/budgets/budget-spending.util.ts
  - backend/src/budgets/budget-float-spending.util.ts
  - backend/src/budgets/budget-generator.service.ts
  - backend/src/budgets/budgets.service.ts
  - frontend/src/components/budgets/utils/wizard-float.ts
  - frontend/src/components/budgets/BudgetWizardFloat.tsx
  - frontend/src/components/transactions/TransactionRow.tsx
  - frontend/src/components/transactions/CategoryInfoWidget.tsx
  - e2e/docs-screenshots/budgets.spec.ts
---

## Decided
- Asset revaluations: `assetValueChangeExclusionSql` added in `readCategoryRows` (whole + split), `readFloatRows` (whole + split) and the wizard analysis. Every budget surface reads through `queryCategorySpendingBuckets`, so that one place covers lines, float, alerts, close, trends, health, transactions status.
- Transactions page float: `getCategoryBudgetStatus` answers an Expense category no line claims (not lined, incl. income lines; not owned by a roll-up) with the float line's figures, `isFloat: true`, `lineCategoryId: null`. The client shows the translated name via the existing "counted in {name}" copy.
- Wizard suggestion: backend returns `uncategorizedOutflows` (monthly history); client `suggestedFloatAmount` sums unclaimed Expense categories' `average` + that average (selected roll-ups claim `rollup.subcategoryIds`).

## Tried and ruled out
- Narrowing the float breakdown click with existing URL filters (accountIds, statuses, amountTo): cannot be exact. The category filter expands children (a lined child shows under its unlined parent), the amount filter reads the split parent's amount, and investment charge postings are not register rows. Left as a question for the maintainer (server-side filter like `reportSide` vs approximate).

## Watch out
- Docs screenshots on this host: Chromium lacks system libs; run Playwright in `mcr.microsoft.com/playwright:v<version>-noble` with `--network host`. Build the e2e images one at a time (`compose build backend`, then `frontend`): building both at once crashed the Docker daemon.
- A transaction POSTed with a `payeeId` takes the payee's default category even when `categoryId` is null; seed an uncategorized row without a payee id.
- Backend `budget-alert.service.spec` fails outside UTC (pre-existing); run unit specs with `TZ=UTC`.
- Frontend: ParserEditorDialog, InvestmentTransactionForm(.duplicate), TransactionForm specs fail on main on this machine too (1s timeouts / environment).
