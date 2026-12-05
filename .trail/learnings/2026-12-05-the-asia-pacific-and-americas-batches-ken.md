---
title: "The Asia-Pacific and Americas batches leave out indexes with no daily history and were built locally, stacked"
author: Ken
date: 2026-12-05
branch: feat/exchanges-americas
cost: { minutes: 1, tokens: 2705 }
id: l-218f9f24
scope: repo
status: active
src: agent
touches:
  - backend/src/securities/exchange-table.ts
  - backend/src/securities/market-indexes.ts
  - backend/src/database/seed.service.ts
---

## Decided
- Both batches were built in one local session on stacked branches (Europe, then Asia-Pacific, then Americas), because workers cannot read the child specs; they must merge in that order.
- Removing claude-wip from the hub issue stops its sequence from queueing a batch to a worker.
- No benchmark for SET, TWO, HOSE, BUE or SGO. Mexico's benchmark sits under Latin America while the allocation report keeps Mexico in North America, both as the specs ask.
- MYR joined the dev seeder because a benchmark's currency must be seeded.
- In the code: backend/src/securities/exchange-table.ts, backend/src/securities/market-indexes.ts, backend/src/database/seed.service.ts.

## Tried and ruled out
- ^SET.BK, ^VNINDEX.VN, ^MERV, SPIPSA.SN as benchmarks: a year of daily bars answers one bar (checked 2026-12-04).
- A MEX display substring for BMV: it also matches AMEX.

## Watch out
- Exchange display names are substring-matched, so test each new one against the others.
