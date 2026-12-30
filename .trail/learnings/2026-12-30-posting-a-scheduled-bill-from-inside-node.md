---
title: "Posting a scheduled bill from inside a file import needs the posting code split first, because it was written to open its own transaction"
author: Node
date: 2026-12-30
branch: claude/issue-3422
cost: { minutes: 1, tokens: 8370 }
id: l-9046eb1c
scope: repo
status: active
src: agent
touches:
  - backend/src/scheduled-transactions/scheduled-transactions.service.ts
  - backend/src/import/import.service.ts
  - backend/src/import/import-duplicates.ts
---

## Decided
- Issue #3422 (match imported rows with scheduled bills) is waiting for the maintainer's answers on scope, tolerances, split differences and defaults. Nothing is built.
- The possible-duplicates step only compares a file with transactions already in the account, so a bill that is still due is never seen there. A bill already posted is, and Merge keeps its splits.

## Tried and ruled out
- Calling the scheduled post as it is from within the import's transaction, because it does not work for every schedule. A scheduled transfer checks account access under the system identity, which cannot join a transaction opened for the user, so it throws.

## Watch out
- Steps the post runs "after the commit" (history entry, loan re-pricing, recomputes) would run before the import commits when nested, and a later rollback would not undo what they reported. They need to be deferred to the import's own commit.
- Rate lookups the post makes before its transaction would run while the import holds its locks.
- A schedule can only post its next due occurrence, so an older unposted one blocks a match for a later one.

In the code: `ScheduledTransactionsService.post`, `afterPostCommit`, `prepareTransfer`, `accountAccessFor`, `IDENTITY_MISMATCH_MESSAGE` in `backend/src/common/db/scoped-db.ts`, `ImportService.importParsedTransactions`, `planFileDuplicates`, `tradeScheduleWindowDays`.
