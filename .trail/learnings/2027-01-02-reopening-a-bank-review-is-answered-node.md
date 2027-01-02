---
title: "Reopening a bank review is answered from the stored SimpleFIN download plus each waiting row's own stored content, and a short download never ends a row's wait"
author: Node
date: 2027-01-02
branch: claude/issue-3491
cost: { minutes: 110, tokens: 723098 }
id: l-f9fe6cb3
scope: repo
status: active
src: agent
touches:
  - backend/src/bank-sync/providers/simplefin/simplefin.provider.spec.ts
  - backend/src/bank-sync/providers/simplefin/simplefin.provider.ts
  - backend/src/bank-sync/simplefin-read-store.service.ts
  - backend/test/integration/simplefin-import.integration.spec.ts
  - backend/test/integration/simplefin-read-store.integration.spec.ts
  - docs/specs/simplefin-bank-sync.md
  - backend/src/bank-sync/bank-sync-stored-review.spec.ts
  - backend/src/bank-sync/bank-sync-stored-review.ts
  - docs/system-invariants.md
  - frontend/src/lib/bank-sync.test.ts
---

## Decided
Issue #3491: a review of waiting rows does not download while a stored download holds the days no complete sync has read. Rows older than that download are shown from what was stored about them when they were left undecided. The download is kept while rows wait, 30 days at most (our choice, one constant). Confirming an old review sets the last success to the time of the download, so the next sync still reads the days since.
Ken agreed on issue #3491 (January 2027): the preview "Sync now" opens, on a first import or the next history batch, reuses a download of the last 24 hours, like "Preview" does. This narrows his rule from issue #3134 that manual syncs are always fresh. Opening and closing that preview spent one of SimpleFIN's 24 daily requests each time.

## Tried and ruled out
- Keeping the wide download behind the oldest waiting row: a second copy of bank data, and it lacks what the daily sync found since.
- Asking the store for the unread days alone: the review of a row older than 88 days ends before those days, so its own download never answered its confirmation. Either range counts now.
- Treating a row missing from a short download as dropped by the bank: the bank can move a row's date by some days to before the download, and confirming then ended its wait. The first week of a short download proves nothing.
- Dropping every older download once a newer one is stored: while the bank fails at SimpleFIN the newer ones do not answer for the account.
Reusing it only when a row is stored as waiting: a first import with ordinary new rows stores none, so the most common case still downloaded every time.

## Watch out
- The day a download was made is only half read, so it must not stand in for the end of a history batch that is over.
- A preview does store waiting rows, so the client must drop its cached connections after one.
- Enable Banking stores no download: reopening reads the bank again.

In the code: `backend/src/bank-sync/bank-sync-stored-review.ts`, `simplefin-read-retention.ts`, `simplefin-read-store.service.ts` (`find`), `SIMPLEFIN_REVIEW_KEEP_DAYS`.
The SimpleFIN integration tests must give the test user the host's time zone: the daily sync reads in the stored zone, and a UTC read never answers a reader in another zone.

In the code: `BankSyncAccountRow.tsx` (`handleSync`), `simplefin-import.integration.spec.ts`.
