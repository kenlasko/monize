---
title: "The Transactions balance chart's future line is the server's account forecast, cut at its anchor, and withheld means no line"
author: Node
date: 2026-12-18
branch: claude/issue-3131
cost: { minutes: 2, tokens: 3928 }
id: l-87a85649
scope: repo
status: active
src: agent
touches:
  - frontend/src/lib/register-balance-forecast.ts
  - frontend/src/app/transactions/page.tsx
  - frontend/src/lib/scheduled-register-rows.ts
  - backend/src/scheduled-transactions/scheduled-occurrence.service.ts
  - docs/specs/register-scheduled-rows.md
---

## Decided
- Issue #3131: with one account in view and an end date after the reader's today, the Balance History line after the Projected divider is `GET /accounts/:id/balance-forecast`, the same projection the account detail page draws. It applies posted future-dated rows AND scheduled occurrences, so history is cut at the forecast's first point (its today) and the forecast owns every later day; adding the two would count posted future rows twice.
- The forecast is asked inside `loadTransactions` with the chart and kept in the register snapshot (`balanceForecast`), so the chart and the projection come from one request. `null` means "no projection asked" (several accounts, a category/payee/tag/search filter, or a range ending today or earlier).
- A withheld (`complete: false`) or failed forecast stops the line at today and shows `BalanceForecastUnavailable` above the chart. Drawing the posted-only line there would be the projection that ignores a bill, under the Projected label.
- Horizon = days from the reader's today to the end date plus one of slack (the server counts from its own today), capped at the endpoint's 730.
- The register's scheduled rows (issue #3131) are the forecast's applied occurrences (`occurrences` on GET /accounts/:id/balance-forecast), never a client projection, so the rows, the running balance and the Balance History line are one answer. Category, memo and split flag come from the occurrence (an override's own), resolved in the occurrence service by the post path's rule.
- Each occurrence is listed on exactly one page: a page takes what the merge would draw from its own first row up to the next page's first row. The next page's first row is read as one row (limit 1) at offset page*limit+1, in parallel with the page itself; a deep link re-reads it after landing.
- An overdue occurrence counts from the first projected day, ordered before that day's posted rows, so tomorrow's rows and the day's close equal the chart's point; it is listed on its own past date with no balance and left out of that day's net.
- The forecast is kept with the account it was asked for (`balanceForecastAccountId`), so an account switch does not draw the previous account's occurrences while its reads are in flight.

## Watch out
- page.test.tsx's `accountsApi` mock needs `getBalanceForecast` for any test that selects one account with a future end date. The call is wrapped in `Promise.resolve().then(...)` so a missing mock is a caught failure, not a whole-register load error.

In the code: frontend/src/lib/register-balance-forecast.ts (`registerForecastHorizon`, `spliceRegisterForecast`), `forecastPromise` and `balanceHistorySeries` in frontend/src/app/transactions/page.tsx.
- An overdue occurrence due before the range's start is counted from tomorrow but not listed (maintainer's decision 4: listed only if inside the range); the chart's overdue marker names that drop.
- With a forecast withheld (complete: false), future posted rows keep ledger-only balances; that predates issue #3131.

In the code: frontend/src/lib/scheduled-register-rows.ts (scheduledOccurrencesOnPage, projectScheduledBalances, registerNarrowed), frontend/src/lib/register-balance-forecast.ts (spliceRegisterForecast), frontend/src/app/transactions/page.tsx (loadTransactions probe), backend/src/scheduled-transactions/scheduled-occurrence.service.ts (occurrenceIsSplit), docs/specs/register-scheduled-rows.md.

## Tried and ruled out
- Bounding a page's occurrences by its own oldest/newest dates: an occurrence dated between two pages fell on neither, and one on a day split across pages fell on both.
- Seeding an empty page's projection from the register's `startingBalance`: the server sends no seed when the page has no rows (`singleAccountSeed` requires data.length > 0). An empty page takes the forecast's own figures instead (balance before the day plus that day's occurrences).
- Splicing only the forecast's own points after today: they fall only on delta days, so a range starting after today or running past the last bill lost its days. The tail is stepped onto every recorded date plus the range ends.
