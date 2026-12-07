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
---

Decided: each balance- or holding-moving handler in ActionHistoryService (undoTransaction*, undoTransfer*, undoInvestment*, undoBulk*, undoAccount, scheduledPostingRemover) returns string[] of accounts it moved; executeUndo puts them in UndoAfterCommit.movedAccountIds and undo()/redo() call recomputeMovedAccounts (NetWorthService.triggerDebouncedRecalc) after the withScopedDb commit. A new handler that recomputes a balance or rebuilds holdings must return its accounts and get a case in the 'net-worth recompute after an undo or redo (INV-CACHE-001)' block of action-history.service.spec.ts. Ruled out: dispatching for an account create/delete undo; the forward create and delete dispatch none, and NetWorthService.ensurePopulated -> refreshStaleAccountsForCurrentMonth recomputes any account with no current-month snapshot on the next net-worth read, so a restored account is filled there (sweepStaleSnapshots would NOT find it: it joins only accounts that already have snapshot rows). Watch out: account-edit undo compares openingBalance as a number and dateAcquired as its first 10 chars; JSON.stringify of the two snapshots differed for '5000.00000000' vs 5000. A bulk_update partner row can be recorded without accountId; undoBulkUpdate falls back to the locked row's account.
