---
title: "A Money trade of a foreign-quoted security carries its own exchange rate, but only when the security is in the file's base currency"
author: Node
date: 2026-12-28
branch: claude/issue-3352
cost: { minutes: 14, tokens: 493212 }
id: l-11c858ce
scope: repo
status: active
src: agent
touches:
  - backend/src/import/mny/README.md
  - backend/src/import/mny/__fixtures__/mny-row-builders.ts
  - backend/src/import/mny/__fixtures__/money-report-exports.ts
  - backend/src/import/mny/map/investment-cash.spec.ts
  - backend/src/import/mny/map/investment-cash.ts
  - backend/src/import/mny/map/map-investments-options.spec.ts
  - backend/src/import/mny/map/map-investments.spec.ts
  - backend/src/import/mny/map/map-investments.ts
  - backend/src/import/mny/map/map-reference.spec.ts
  - backend/src/import/mny/map/map-reference.ts
---

## Decided
Issue #3352: Money Plus stores a rate on each transaction, from the account's currency to the file's base currency. When the security is quoted in the base currency that is the trade's own rate, so the import uses it before the file's rate table and before any market rate. It reproduces Money's own price, commission and total.

The figures are divided by the rate as Monize stores it (ten places), like every other conversion, so an edit that recomputes the cash from total and rate gets the same cash back.

In the code: `TRN.dRateToBase`, read as `rateToBase`; `recordedTradeRate` in backend/src/import/mny/map/recorded-trade-rate.ts, used by `convertToSecurityCurrency`.

## Tried and ruled out
- Multiplying by Money's unrounded rate. It is a hair closer to Money for JPY or IDR, but the total times the stored rate then misses the cash by a cent or more, and a memo edit would move the account balance.
- Reading the base-currency amount Money stores beside the rate (`TRN.amtBase`). On one row of the regression file it holds another row's figure.
- Using the file's single current rate for rows that record none. It is dated after the trades (INV-FX-001), so those rows still take the market rate with a warning.

## Watch out
- Money writes null or 0 on rows it recorded no rate for: in the regression file, dividends-style income rows, a reinvestment and the option side of an exercise.
- A foreign security held in a base-currency account has no rate of its own anywhere in the file.
- Figures compared with Money's own cash rows must be in the account's currency. A converted CD redemption stopped collapsing its principal and interest split because its interest had already been converted (`cashAccruedInterest`).
