---
title: Money 2000 and 2001 files keep scheduled series as transaction templates; a row is the pending next occurrence only when it and its template name each other
author: Ken
date: 2026-12-10
branch: fix/mny-money2000-scheduled-transactions
cost: { minutes: 70, tokens: 574414 }
id: l-977228db
scope: repo
status: active
replaces: l-8972fc42
src: agent
touches:
  - backend/src/import/mny/README.md
  - backend/src/import/mny/__fixtures__/README.md
  - backend/src/import/mny/__fixtures__/mny-fixtures.ts
  - backend/src/import/mny/__fixtures__/sample-money2000-de.mny
  - backend/src/import/mny/mny-inspect.spec.ts
  - backend/src/import/mny/mny-parser.service.spec.ts
  - backend/src/import/mny/mny-parser.service.ts
  - backend/src/import/mny/model/mny-model.spec.ts
  - backend/src/import/mny/model/mny-money99.ts
---

## Decided
- An MSISAM `.mny` file with no `BILL` table (Money 2000 / 2001) stores a scheduled series exactly as Money 99 does: a `TRN` template (`frq != -1`) whose `htrnSrc` names one pending instance (`frq = -1`, same account, dated at the next due date, not in Money's register). Read as postings, every series' next occurrence imported as a real transaction (issue #2975, German Money 2000 v8.0).
- A row is hidden as pending only when the link runs both ways: the instance's own `htrnSrc` names its template back. Measured on all 11 series across the two Money 99 fixtures and the German file; a posted occurrence has `htrnSrc` null. A one-way link is left alone, because hiding a real posting shorts the balance silently.
- The rest of the pending occurrence is flagged with it (Money Plus UNPOSTED bit): its `TRN_SPLIT` children and the `TRN_XFER` partner of the instance or any child (a scheduled loan payment's principal leg in the loan account).
- Missing-field notices are silenced per version from measured sets: Money 99 keeps its five; Money 2000/2001 only `CRNC.hidden`, `CRNC_EXCHG.historical`, `TRN.billSeries` (those files write `ACCT.fWatch` and `TRN_INV.amtInt`).

## Tried and ruled out
- Reading the instance from a `grftt` bit: Money 2000 marks templates 0x8800 and instances 0x9800, Money 99 uses 0x200/0x400 and Money Plus 0x200000/0x60000. One small file is not enough to trust a new mask (the README's bit-mask rule); the link is data the file states.
- Reusing the Money 99 absent-field set for Money 2000/2001: it would hide a real missing `TRN_INV.interest` from a Money 2001 investment file.

## Watch out
- `cpmtsRemaining` was -1 on every template in all three files, so series import unbounded; a bounded Money 2000 series has not been seen.
- The German file also showed a category crossover (`Versicherung`, lType 3, filed under Ausgaben) and an uncoded `Zins` (lType -1) under Einnahmen; the fixture-wide category evidence test records the crossover rather than asserting there is none.
- Its watch account `Anlagefavoriten` carries `fWatch = false`, unlike every other fixture's "Investments to Watch".
- The e2e Money 2001 spec asserted the old "has no BILL table" note; it now asserts the note is gone.

In the code: `backend/src/import/mny/tables/template-bills.ts` (`readTemplates`, `pendingInstanceHandles`), `tables/read-transactions.ts` (`markPendingInstances`), `model/mny-money99.ts` (`MONEY2000_ABSENT_FIELDS`), `mny-parser.service.ts` (`versionNeverWrote`), fixture `__fixtures__/sample-money2000-de.mny`.
