---
title: Every undo/redo handler returns the accounts it moved for the net-worth recompute (INV-CACHE-001)
author: Ken
date: 2026-12-07
branch: fix/inv-cache-001-undo-dispatches-recompute
cost: { minutes: 4, tokens: 3790 }
id: l-0da0d41f
scope: repo
status: active
src: agent
touches:
  - backend/src/action-history/action-history.service.ts
  - backend/src/action-history/moved-account.ts
  - frontend/src/lib/balance-cache.guard.test.ts
---

Decided: each balance- or holding-moving handler in ActionHistoryService returns MovedAccountId[] (backend/src/action-history/moved-account.ts, a branded string that only recalculateBalance, rebuildHoldings and movedAccount() produce); executeUndo puts them in the required UndoAfterCommit.movedAccountIds (every case states it, or tsc fails) and undo()/redo() call recomputeMovedAccounts (NetWorthService.triggerDebouncedRecalc) after the withScopedDb commit. moved-account.guard.spec.ts fails a method that discards a recompute's MovedAccountId as a bare statement or runs one without returning MovedAccountId/UndoAfterCommit. An account delete's undo returns the restored account: its monthly_account_balances rows went with the delete (ON DELETE CASCADE) and sweepStaleSnapshots only finds accounts that still have snapshot rows. On the client, balance-cache.guard.test.ts parses every apiClient write in src/ and requires invalidation unless the route (and verb) is classified in MOVES_NO_MONEY; CLEARS_EVERYTHING routes must call clearAllCache(). Ruled out: a frontend guard over a hand list of money routes (a route nobody added was never checked), and classifying a whole route prefix for every verb (it waved through DELETE /categories/:x and the security edit). Watch out: account-edit undo compares openingBalance as a number and dateAcquired as its first 10 chars; JSON.stringify of the two snapshots differed for '5000.00000000' vs 5000. A bulk_update partner row can be recorded without accountId; undoBulkUpdate falls back to the locked row's account.
