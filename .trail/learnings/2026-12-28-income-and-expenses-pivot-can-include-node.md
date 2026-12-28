---
title: "Income and expenses pivot can include realized gains: a sale is its own line, the account filter treats both sides as Income vs Expenses does"
author: Node
date: 2026-12-28
branch: claude/issue-3379
cost: { minutes: 54, tokens: 431438 }
id: l-e2295f53
scope: repo
status: active
src: agent
touches:
  - backend/src/reports/report-pivot-realized.spec.ts
  - backend/test/integration/report-pivot-realized-gains.integration.spec.ts
  - docs/specs/custom-report-pivot.md
  - docs/specs/investment-charges.md
  - docs/system-invariants.md
  - website/docs/reports.html
  - website/docs/reports.md
  - website/docs/search-index.json
  - frontend/src/components/reports/CustomReportForm.test.tsx
  - frontend/src/components/reports/CustomReportForm.tsx
---

## Decided
- Issue #3379 (Ken agreed to all four recommendations): with the switch on, the lines are Operating result, Realized capital gains, Realized capital losses, Overall result; with it off, Net income stays. With transfers: Overall result, Transfers, Overall total.
- A sale has only an account and a date, so only account filters and the axes Year, Quarter, Month, Week, Account and Account type apply. Anything else leaves the gains out with a note, never a mix of filtered and unfiltered figures.
- The trading fee overlap is disclosed, not netted (INV-CHARGE-006), the same as Income vs Expenses.
- An account filter naming one half of a brokerage and cash pair reads the pair's sales, but income and expenses match only the named accounts, as Income vs Expenses does. The guide tells the reader to choose both.

## Tried and ruled out
- Widening the account filter to the linked half for income and expenses when the switch is on: the switch would then change the Operating result, and the two reports would disagree.

## Watch out
- ReportsService takes InvestmentTransactionsService as its fifth constructor argument. Ten older integration specs build it by hand and pass a stub with getRealizedGains.
- The backend targets a library without Array.at. Jest passes such a spec; nest build and npm run typecheck fail on it, and plain tsc --noEmit can hide it if it ran before the spec was written.
- Categorized investment charges and dividends land under OTHER on an Account type axis, because the posting rows are read without their account type. That predates this change.

In the code: backend/src/reports/report-realized-sales.ts, report-pivot-income-expense.ts, reports.service.ts readRealizedSales and readPostingRows; config.pivot.includeRealizedGains.
