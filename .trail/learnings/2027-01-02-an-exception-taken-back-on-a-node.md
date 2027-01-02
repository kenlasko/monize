---
title: "An exception taken back on a syncing bank account waits for a decision, and Downloaded transactions keeps its own list apart from the SimpleFIN downloads"
author: Node
date: 2027-01-02
branch: claude/issue-3493
cost: { minutes: 84, tokens: 834389 }
id: l-5776588c
scope: repo
status: active
src: agent
touches:
  - backend/src/bank-sync/bank-sync-connections.service.ts
  - backend/src/bank-sync/bank-sync-downloads.service.spec.ts
  - backend/src/bank-sync/bank-sync-downloads.service.ts
  - backend/src/bank-sync/simplefin-credentials.service.ts
  - backend/test/integration/simplefin-import.integration.spec.ts
  - docs/specs/bank-sync.md
  - docs/specs/simplefin-bank-sync.md
  - frontend/src/components/settings/bank-sync/BankSyncDownloadsModal.test.tsx
  - frontend/src/i18n/messages/en/settings.json
  - frontend/src/i18n/messages/xx/settings.json
---

## Decided
Ken agreed on issue #3493 to keep one encrypted list of the last download per bank account, for every provider, and to drop the Preview button on accounts that already sync. Each exception in that list has its own button to take it back.

An exception taken back waits for a decision when no preview would offer the row again. Otherwise the next sync imports it unasked, or, once the row is older than the days a sync reads, nobody ever sees it again. If the stored list no longer has the row, the request is refused instead.

What happened to a row is worked out when the list is opened, from the ledger and the waiting rows. Only the bank's own fields are stored, so a later decision shows at once.

Confirming a review also imports the clear new rows it does not list. Left out of the selection, they would start to wait.

## Tried and ruled out
- Building the list from the stored SimpleFIN downloads: Enable Banking has none, and they expire.
- Skipping a download because it was "reused": one SimpleFIN read serves every account of its connection, so the second account's list stayed empty. The download times are compared instead.
- Deleting only through the foreign key: stopping a SimpleFIN bank, disconnecting SimpleFIN and "Delete my data" all keep the connection or bank account row, so each deletes the list itself.

## Watch out
- Undoing a transaction delete does not restore its link in the bank ledger, so such a row still reads as deleted.
- "Delete my data" still leaves the content kept in bank_sync_waiting_rows; that was there before this change.
- A SimpleFIN history batch that is confirmed is not offered again: the next preview starts after it.

In the code: backend/src/bank-sync/bank-sync-downloads.service.ts (`record`, `view`, `removeExceptions`, `mustWait`), `needsDecision` and `waitingAbsent` in bank-sync-preview.service.ts, docs/specs/bank-sync.md section 7c. Integration runs need `mirror.gcr.io/library/postgres:18` in Docker; a tmpfs data directory with fsync off cuts the time.
