---
title: "Money 2000 and 2001 files keep scheduled series as transaction templates, so their pending next occurrence must be found by its template link, not a flag bit"
author: Ken
date: 2026-12-10
branch: fix/mny-money2000-scheduled-transactions
cost: { minutes: 18, tokens: 297951 }
id: l-8972fc42
scope: repo
status: active
src: agent
touches:
  - backend/src/import/mny/tables/template-bills.ts
---

## Decided
- An MSISAM `.mny` file with no `BILL` table (Money 2000 / 2001) stores a scheduled series exactly as Money 99 does: a `TRN` template (`frq != -1`) whose `htrnSrc` names one pending instance (`frq = -1`, dated at the next due date, not in Money's register). Read as postings, every series' next occurrence imported as a real transaction (issue #2975, German Money 2000 v8.0).
- The pending instance is identified by the template's `htrnSrc` link, plus its `TRN_XFER` partner, and flagged with the Money Plus UNPOSTED bit so the mappers skip it. Series come from the same template reader Money 99 uses.

## Tried and ruled out
- Reading the instance from a `grftt` bit: Money 2000 marks templates 0x8800 and instances 0x9800, Money 99 uses 0x200/0x400 and Money Plus 0x200000/0x60000. One small file is not enough to trust a new mask (the README's bit-mask rule); the link is data the file states.

## Watch out
- The German file also showed a category crossover (`Versicherung`, lType 3, filed under Ausgaben) and an uncoded `Zins` (lType -1) under Einnahmen; the fixture-wide category evidence test records the crossover rather than asserting there is none.
- Its watch account `Anlagefavoriten` carries `fWatch = false`, unlike every other fixture's "Investments to Watch".

In the code: `backend/src/import/mny/tables/template-bills.ts` (`keepsSeriesInTransactions`, `pendingInstanceHandles`), `tables/read-transactions.ts` (`markPendingInstances`), fixture `__fixtures__/sample-money2000-de.mny`.
