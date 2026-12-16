---
title: "Money Plus bills: a finished series keeps its BILL row, and a series need not keep a row per payment"
author: Node
date: 2026-12-16
branch: claude/issue-3080
cost: { minutes: 16, tokens: 150893 }
id: l-3130a583
scope: repo
status: active
src: agent
touches:
  - backend/src/import/mny/README.md
  - backend/src/import/mny/__fixtures__/mny-row-builders.ts
  - backend/src/import/mny/map/bill-cadence.spec.ts
  - backend/src/import/mny/map/bill-cadence.ts
  - backend/src/import/mny/map/map-bills.spec.ts
  - backend/src/import/mny/map/map-bills.ts
  - backend/src/import/mny/model/mny-rows.ts
  - backend/src/import/mny/tables/read-bills.spec.ts
  - backend/src/import/mny/tables/read-bills.ts
  - backend/src/import/mny/tables/template-bills.spec.ts
---

## Decided
- Issue #3080 (Money Plus Sunset 17.0.120.3817, no sample file; the maintainer could not reproduce and other Sunset users import fine). A series with a set number of payments, all made, keeps its BILL row with iinstNextUnpaid == cInstMax (a paid one-time bill: 1 and 1); unbounded series carry cInstMax -1. Such a series is now not a candidate.
- Monthly series (frq 3) with only a few BILL rows a year apart read as yearly because the date inference outranks frq. Each gap is now divided by the iinst step between its rows, but only when every sampled row's iinst is known and rises strictly with the dates; otherwise each gap is one occurrence, exactly as before. That fallback is what keeps files that already import correctly (issue #1150's yearly series, one row per occurrence) unchanged.

## Tried and ruled out
- Letting frq win whenever the observed gaps are whole multiples of its cycle: issue #1150's wrong code (every two months) divides a yearly gap too, so it would have kept that bug.

## Watch out
- Neither committed Money Plus fixture (money2002.mny, money2008.mny) has BILL rows, though both have the iinstNextUnpaid column, so this rests on the reporter's description and unit tests.
- The same reporter (issue #2963 attachment monize-lessons-learned.md) saw one hbillHead cover ~120 BILL rows pointing at posted transactions, where only rows sharing lHtrn behaved as a series. Grouping by hbillHead was not changed; that is the next suspect if a Sunset file still imports odd bills.

In the code: backend/src/import/mny/map/map-bills.ts (isFinished, resolveSeriesFrequency), map/bill-cadence.ts (inferFrequencyFromInstances), tables/read-bills.ts (iinstNextUnpaid -> nextUnpaidInstance, default -1).
