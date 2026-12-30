---
title: "Posting a scheduled bill from inside a file import needs the posting code split first, because it was written to open its own transaction"
author: Node
date: 2026-12-30
branch: claude/issue-3422
cost: { minutes: 149, tokens: 1183605 }
id: l-9046eb1c
scope: repo
status: active
src: agent
touches:
  - backend/src/scheduled-transactions/scheduled-transactions.service.ts
  - backend/src/import/import.service.ts
  - backend/src/import/import-duplicates.ts
  - backend/src/i18n/locales/de/errors.json
  - backend/src/i18n/locales/es/errors.json
  - backend/src/i18n/locales/fr/errors.json
  - backend/src/i18n/locales/hi/errors.json
  - backend/src/i18n/locales/id/errors.json
  - backend/src/i18n/locales/it/errors.json
  - backend/src/i18n/locales/ja/errors.json
---

## Decided
- Issue #3422 (match imported rows with scheduled bills) is waiting for the maintainer's answers on scope, tolerances, split differences and defaults. Nothing is built.
- The possible-duplicates step only compares a file with transactions already in the account, so a bill that is still due is never seen there. A bill already posted is, and Merge keeps its splits.
Issue #3422 (Ken agreed to the recommendations): a CSV, QIF or OFX row can post the scheduled occurrence it pays. Four review rounds shaped the rule:
- A payee equal only once numbers and suffixes are dropped is a possible match, never an exact one, because "Car Loan 1" and "Car Loan 2" normalize to the same name and an exact match starts as posted.
- Every file of an import is checked before the first one is written, so a schedule is offered only in the first file that lists it, and a transfer is held when another file goes to the account it pays into.
- Rows the bank marks as transfers are offered too. The duplicate check leaves them out, so they are held against the account separately first.

In the code: backend/src/import/match-scheduled-occurrences.ts, backend/src/import/scheduled-match-rows.ts, backend/src/scheduled-transactions/scheduled-import-occurrences.service.ts, frontend/src/lib/import-scheduled.ts; spec docs/specs/import-scheduled-match.md.

## Tried and ruled out
- Calling the scheduled post as it is from within the import's transaction, because it does not work for every schedule. A scheduled transfer checks account access under the system identity, which cannot join a transaction opened for the user, so it throws.
- Reusing the duplicate check's rows as the candidates: scheduled transfers were never offered.
- Pricing a payroll deduction on the due date: the posting caps it on the bank's date, in that year, after the file's earlier paycheques, so the reviewed lines were refused.
- Matching a later file against what the first file will post: it was refused with a 409 when the rows overlapped.

## Watch out
- Steps the post runs "after the commit" (history entry, loan re-pricing, recomputes) would run before the import commits when nested, and a later rollback would not undo what they reported. They need to be deferred to the import's own commit.
- Rate lookups the post makes before its transaction would run while the import holds its locks.
- A schedule can only post its next due occurrence, so an older unposted one blocks a match for a later one.

In the code: `ScheduledTransactionsService.post`, `afterPostCommit`, `prepareTransfer`, `accountAccessFor`, `IDENTITY_MISMATCH_MESSAGE` in `backend/src/common/db/scoped-db.ts`, `ImportService.importParsedTransactions`, `planFileDuplicates`, `tradeScheduleWindowDays`.
- Anything that can fetch an exchange rate or authorize an account runs before the import's transaction, which holds the schedule and account locks.
- An occurrence a settlement rule already claimed is ahead of the cursor and must be passed over, or later rows look blocked.
- Matching compares the amount on the due date, so a paycheque that is over 10% higher because a deduction ran out is not offered.
