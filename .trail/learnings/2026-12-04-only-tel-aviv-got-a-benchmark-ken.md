---
title: "Only Tel Aviv got a benchmark in the Middle East batch: the other Yahoo indexes have no daily history"
author: Ken
date: 2026-12-04
branch: claude/issue-2783
cost: { minutes: 26, tokens: 159164 }
id: l-54b50981
scope: repo
status: active
replaces: l-bf5677
src: agent
touches:
  - backend/src/securities/exchange-table.ts
---

## Decided
- The five exchanges (TASE, TADAWUL, QSE, DFM, CAI) shipped once the child issue bodies (#2751, #2772-#2775) were read with gh; this replaces the learning that the batch stopped for lack of specs.
- Only TA-125 is a benchmark. The owner chose to leave out the Saudi, Dubai and Egypt indexes although the child specs name them.
- Yahoo's old search display names (Saudi Stock Exchange, DOH, Cairo Stock Exchange) are row aliases, so securities stored from earlier lookups still price.
- In the code: backend/src/securities/exchange-table.ts, market-indexes.ts and the no-benchmark list in market-indexes.spec.ts.

## Tried and ruled out
- ^TASI.SR, DFMGI.AE, ^CASE30: a 1d-interval request answers only the latest bar (checked 2026-12-04), whatever the range. A symbol resolving is not enough; request a year of daily bars before adding an index.

## Watch out
- SAR, AED, QAR and EGP are not in the dev seeder's currencies, and a security's currency is a foreign key.
- Unverified: whether MSN serves XTAE and names ILA; a currency-less agorot answer would not be divided by 100.
