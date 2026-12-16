---
title: "Money Plus bills: a finished series is judged by its head row, and a gap is divided by the payments it spans"
author: Node
date: 2026-12-16
branch: claude/issue-3080
cost: { minutes: 3, tokens: 27826 }
id: l-c6adfb2b
scope: repo
status: active
replaces: l-3130a583
src: agent
touches:
  - backend/src/import/mny/map/map-bills.spec.ts
  - backend/src/import/mny/map/map-bills.ts
  - backend/src/import/mny/model/mny-rows.ts
  - backend/src/import/mny/tables/read-bills.spec.ts
  - backend/src/import/mny/tables/read-bills.ts
  - docs/ms-money-data-model.md
  - backend/src/import/mny/README.md
  - backend/src/import/mny/__fixtures__/mny-row-builders.ts
  - backend/src/import/mny/map/bill-cadence.spec.ts
  - backend/src/import/mny/map/bill-cadence.ts
---

## Decided
- Issue #3080 (Money Plus Sunset, no sample file). A finished bounded series keeps its BILL row with iinstNextUnpaid == cInstMax; unbounded is cInstMax -1. The series' head row (hbill == hbillHead) decides, else the representative; never "any row says finished", since an old row with a since-raised limit would drop a live bill.
- Monthly series kept as a few rows a year apart read as yearly. Each gap is divided by the iinst step, only when every sampled iinst is known and rises with the dates; otherwise one occurrence per gap, as before. A missing iinst reads -1 (0 is a real first instance and would pass for the start of a counted run).

## Tried and ruled out
- Letting frq win when gaps are whole multiples of its cycle: issue #1150's wrong code (every two months) divides a yearly gap too.

## Watch out
- No committed fixture has BILL rows; this rests on the reporter's description and unit tests.
- A bounded series with payments left still imports with no occurrences_remaining (needs the bill writer); the next suspect after that is grouping by hbillHead, which the reporter saw cover ~120 rows.

In the code: backend/src/import/mny/map/map-bills.ts (seriesAuthority, isFinished, resolveSeriesFrequency), map/bill-cadence.ts (inferFrequencyFromInstances), tables/read-bills.ts.
