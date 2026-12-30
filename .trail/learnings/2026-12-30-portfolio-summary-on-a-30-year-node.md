---
title: "Portfolio summary on a 30-year history was slow because exact FX sums re-read the same decimals, not because of SQL"
author: Node
date: 2026-12-30
branch: claude/issue-3419
cost: { minutes: 23, tokens: 307848 }
id: l-abfce103
scope: repo
status: active
src: agent
touches:
  - backend/src/common/fx-aggregate.ts
  - backend/src/common/fx-conversion.spec.ts
  - backend/src/common/fx-conversion.ts
  - backend/src/common/time-series/rate-index.util.ts
  - backend/src/common/time-series/xirr.util.spec.ts
  - backend/src/common/time-series/xirr.util.ts
  - backend/src/net-worth/daily-cash-balances.util.spec.ts
  - backend/src/net-worth/daily-cash-balances.util.ts
  - backend/src/net-worth/net-worth-rate-fill.spec.ts
  - backend/src/net-worth/net-worth.service.ts
---

## Decided
Issue #3419 (about 5 s for a cache miss) was reproduced on synthetic data of the reported size: 6.0 s, of which 4.4 s was CPU in the day-by-day valuation. Most of that was the exact-decimal conversion added for correct report rounding after the earlier speed-up (#1895), which turned each amount and rate back into decimals from its printed text several times per holding per day. Reading each rate once per observation and each amount once, plus fetching cash balances only for the days they change, brought it to 2.2 s with every figure bit-for-bit equal.

Stored checkpoints of past history were left out on purpose: the cheap repeated work came first, and checkpoints need their own agreed design (retroactive trades, prices, rates and splits must all invalidate them).

## Tried and ruled out
A forward-moving price cursor instead of a binary search per holding per day: only about 0.1 s of 2.2 s, not worth a second price reader.
Running the valuation and the return calculation at the same time: the return calculation holds the event loop, so the valuation the dashboard is waiting for would answer later.

## Watch out
The growth-rate figure (CAGR) reads the wall clock, so two runs always differ in its last digits; leave it out of an equality check.
The money-weighted return has a slow path that only a losing portfolio with withdrawals reaches; a benchmark with a gaining portfolio never shows it.
The by-security breakdown has three sampling modes, and the month-end one reads the daily balances too.
The full page still walks the history twice, because the summary may not wait for missing rates to be fetched and the performance card may.

In the code: backend/src/common/fx-conversion.ts, backend/src/net-worth/daily-cash-balances.util.ts, loadDailyCashBalances and foldDailyInvestments in backend/src/net-worth/net-worth.service.ts, backend/src/common/time-series/xirr.util.ts.
