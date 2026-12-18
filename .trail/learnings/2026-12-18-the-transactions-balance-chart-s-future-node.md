---
title: "The Transactions balance chart's future line is the server's account forecast, cut at its anchor, and withheld means no line"
author: Node
date: 2026-12-18
branch: claude/issue-3131
cost: { minutes: 1, tokens: 1578 }
id: l-87a85649
scope: repo
status: active
src: agent
touches:
  - frontend/src/lib/register-balance-forecast.ts
  - frontend/src/app/transactions/page.tsx
---

## Decided
- Issue #3131: with one account in view and an end date after the reader's today, the Balance History line after the Projected divider is `GET /accounts/:id/balance-forecast`, the same projection the account detail page draws. It applies posted future-dated rows AND scheduled occurrences, so history is cut at the forecast's first point (its today) and the forecast owns every later day; adding the two would count posted future rows twice.
- The forecast is asked inside `loadTransactions` with the chart and kept in the register snapshot (`balanceForecast`), so the chart and the projection come from one request. `null` means "no projection asked" (several accounts, a category/payee/tag/search filter, or a range ending today or earlier).
- A withheld (`complete: false`) or failed forecast stops the line at today and shows `BalanceForecastUnavailable` above the chart. Drawing the posted-only line there would be the projection that ignores a bill, under the Projected label.
- Horizon = days from the reader's today to the end date plus one of slack (the server counts from its own today), capped at the endpoint's 730.

## Watch out
- page.test.tsx's `accountsApi` mock needs `getBalanceForecast` for any test that selects one account with a future end date. The call is wrapped in `Promise.resolve().then(...)` so a missing mock is a caught failure, not a whole-register load error.

In the code: frontend/src/lib/register-balance-forecast.ts (`registerForecastHorizon`, `spliceRegisterForecast`), `forecastPromise` and `balanceHistorySeries` in frontend/src/app/transactions/page.tsx.
