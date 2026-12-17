---
title: "Income vs Expenses can include realized gains: read in the reports facade, left out of category group views, fee overlap disclosed not netted"
author: Node
date: 2026-12-17
branch: claude/issue-3076
cost: { minutes: 37, tokens: 442925 }
id: l-e8892e2c
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/reports/IncomeVsExpensesReport.test.tsx
  - frontend/src/components/reports/IncomeVsExpensesReport.tsx
  - frontend/src/components/reports/IncomeVsExpensesTooltip.tsx
  - frontend/src/components/reports/income-vs-expenses-realized-export.ts
  - frontend/src/i18n/messages/de/reports.json
  - frontend/src/i18n/messages/en-GB/reports.json
  - frontend/src/i18n/messages/en/reports.json
  - frontend/src/i18n/messages/es/reports.json
  - frontend/src/i18n/messages/fr/reports.json
  - frontend/src/i18n/messages/hi/reports.json
---

## Decided
- Issue #3076 (Ken): a persisted switch on its own row (localStorage `monize-reports-income-vs-expenses-include-realized`) adds realized capital gains and losses to the Income vs Expenses report; the dashboard widget has the same option in its server-stored widget config (`includeRealizedGains`). With it on, the account picker offers investment accounts.
- The server answers it: `includeRealizedGains` on GET /built-in-reports/income-vs-expenses. `BuiltInReportsService` reads the sales from `InvestmentTransactionsService.getRealizedGains` (same replay as the Realized Gains report, resolves a brokerage's linked cash account) and passes them to `IncomeReportsService` as `realizedSales`; `withRealizedResult` folds per-period gains / losses / totalResult as FxAggregates and window totals that are null while any sale's gain is unknown.
- A sale has no category group, so a category-group filter or the By group view does not ask for realized gains, and a hint beside the switch says so.
- A categorized trading fee on a sale is both an expense and inside the realized gain (INV-CHARGE-006). The total result is NOT netted for it; the existing TradingChargesNote under the cards discloses the overlap.

## Tried and ruled out
- Injecting InvestmentTransactionsService into IncomeReportsService: eight integration specs build it with `new IncomeReportsService(dataSource, currency)`, so the fetch lives in the facade instead.
- Adding every sale to a group-filtered operating net: mixes a filtered figure with an unfiltered one (review finding).

## Watch out
- Window realized totals fold every known sale directly, not through the drawn periods, so a sale outside `data` (the 1000-period cap) is not silently dropped.
- The stored account selection is pruned against ALL accounts now; with the switch off the report filters investment ids out before asking, so they survive for when it is on again.

In the code: backend/src/built-in-reports/income-realized-result.ts, built-in-reports.service.ts getIncomeVsExpenses, frontend/src/components/reports/IncomeVsExpensesRealized*.tsx, IncomeExpensesBarChart.tsx.
