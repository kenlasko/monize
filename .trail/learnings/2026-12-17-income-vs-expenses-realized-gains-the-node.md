---
title: "Income vs Expenses realized gains: the server refuses them under a category group scope, and other views key on realized figures being shown, not on the switch"
author: Node
date: 2026-12-17
branch: claude/issue-3076
cost: { minutes: 4, tokens: 31535 }
id: l-5fd50d5a
scope: repo
status: active
replaces: l-e8892e2c
src: agent
touches:
  - website/docs/reports.html
  - website/docs/reports.md
  - website/docs/search-index.json
  - frontend/src/components/dashboard/IncomeExpensesBarChart.test.tsx
  - frontend/src/components/dashboard/IncomeExpensesBarChart.tsx
  - frontend/src/components/reports/IncomeVsExpensesReport.test.tsx
  - frontend/src/components/reports/IncomeVsExpensesReport.tsx
  - backend/src/built-in-reports/built-in-reports.service.spec.ts
  - backend/src/built-in-reports/built-in-reports.service.ts
---

## Decided
- Issue #3076: realized capital gains are added to Income vs Expenses only on request (`includeRealizedGains`), read in the reports facade from the Realized Gains replay, folded per period and for the window (window totals fold every known sale directly).
- A sale has no category group. The server ignores `includeRealizedGains` when the request also carries `categoryGroupIds` or `groupBy`, not only the client: a direct API caller would otherwise get every sale added to a group-filtered net (review finding, "a refusal is only worth its least-guarded entry point").
- Anything that steps aside for the realized view (the tagged-transfer Balance view and its switch) keys on `realizedAsked` (realized figures actually requested and drawn), never on the raw switch: under a group scope the switch can be on while nothing replaces Savings.
- A picker shows the same filtered selection the request uses (widget `accountIds`, report `selectedAccountIds`), so the screen never claims a selection the chart is not reading.
- The categorized trading-fee overlap (INV-CHARGE-006) is disclosed, not netted out of the total result.

## Tried and ruled out
- Injecting InvestmentTransactionsService into IncomeReportsService: eight integration specs construct it directly.

## Watch out
- A test asserting a control is hidden needs a fixture where it would otherwise show (the tag-bucket fixture), or it passes for the wrong reason.

In the code: backend/src/built-in-reports/built-in-reports.service.ts getIncomeVsExpenses (groupScoped), income-realized-result.ts; frontend IncomeVsExpensesReport.tsx `realizedAsked`, IncomeExpensesBarChart.tsx picker `value={accountIds}`.
