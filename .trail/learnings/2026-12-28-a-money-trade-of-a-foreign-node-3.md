---
title: "A Money trade of a foreign-quoted security carries its own exchange rate, and lends it to trades in the same account that record none"
author: Node
date: 2026-12-28
branch: claude/issue-3352
cost: { minutes: 10, tokens: 18746 }
id: l-5e4de7cd
scope: repo
status: active
replaces: l-3dc6926b
src: agent
touches:
  - backend/src/import/mny/README.md
  - backend/src/import/mny/map/map-investments.spec.ts
  - backend/src/import/mny/map/map-investments.ts
  - backend/src/import/mny/map/recorded-trade-rate.ts
  - backend/src/import/mny/mny-regression-fixture.spec.ts
  - docs/ms-money-data-model.md
  - docs/system-invariants.md
  - website/docs/importing-from-microsoft-money.html
  - website/docs/importing-from-microsoft-money.md
  - website/docs/search-index.json
---

## Decided
Issue #3352: Money Plus stores a rate on a trade, from the account's currency to the file's base currency. When the security is quoted in the base currency that is the trade's own rate, so it is used first. A trade that records none takes the newest rate recorded in the same account, or in the file's rate table, on or before its date; then the market's. All 20 cross-currency trades of the regression file then match Money's report.

In the code: `TRN.dRateToBase`; `recordedRate` and `accountFxLookups` in backend/src/import/mny/map/recorded-trade-rate.ts.

## Tried and ruled out
- Sending trades with no recorded rate straight to the market: one holding was then valued at two rates, or in two currencies when no provider answered.
- Lending a rate to every account: a foreign stock elsewhere silently took a rate weeks old instead of its own day's market rate. Voided trades lend nothing either.
- Multiplying by Money's unrounded rate: the total times the stored rate misses the cash for JPY or IDR, and a memo edit would move the balance.
- The base-currency amount stored beside the rate (`TRN.amtBase`): on one row it is another row's figure.

## Watch out
- Figures compared with Money's own cash rows must be in the account's currency. A converted CD redemption stopped collapsing its principal and interest split (`cashAccruedInterest`).
