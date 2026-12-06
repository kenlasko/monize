---
title: "INV-RULE-001 undo: net-worth recompute after a structural undo"
author: Ken
date: 2026-12-06
branch: fix/inv-rule-001-undo-dispatches-recompute
cost: { minutes: 1, tokens: 6910 }
id: l-83952613
scope: repo
status: active
src: agent
touches:
  - backend/src/action-history/action-history.service.ts
  - backend/src/action-history/rule-run-undo.ts
---

decided: ActionHistoryService.undo/redo now dispatch NetWorthService.triggerDebouncedRecalc after the commit through recomputeMovedAccounts, fed by UndoAfterCommit.movedAccountIds. Only two handlers feed it: the rule-run undo (undoRuleRun's affectedAccountIds) and undoTransactionCreate (the row's own account plus each leg removeLockedTransactionLeg removed), including a scheduled posting's transaction kind via the remover closure. NetWorthService is resolved lazily with moduleRef.get(..., { strict: false }) like BondPriceService, and a failure is only logged because the undo has committed.
ruled out: injecting NetWorthService through the constructor: ActionHistoryService uses moduleRef for its cross-module collaborators to avoid cycles, and its specs build the module with only DataSource.
watch out: before this, NO undo handler dispatched a net-worth recompute (only invalidatePortfolioSummary). undoTransactionUpdate, undoTransactionDelete, undoTransfer, undoBulkTransaction, undoInvestmentTransaction, undoAccount and a posted transfer/investment's undo still return no movedAccountIds, so their snapshots wait for sweepStaleSnapshots. A spec that builds ActionHistoryService and undoes a create needs a NetWorthService provider, or the dispatch only logs a warning.
