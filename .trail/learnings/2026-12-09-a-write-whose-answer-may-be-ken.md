---
title: "A write whose answer may be lost clears the client caches even on failure, except a rule run, which keeps them on a refusal"
author: Ken
date: 2026-12-09
branch: fix/inv-cache-001-undo-followups
cost: { minutes: 37, tokens: 139691 }
id: l-dee18a0d
scope: repo
status: active
src: agent
touches:
  - backend/src/action-history/action-history.service.spec.ts
  - frontend/src/lib/action-history.test.ts
  - frontend/src/lib/action-history.ts
  - frontend/src/lib/backupApi.test.ts
  - frontend/src/lib/backupApi.ts
  - frontend/src/lib/balance-cache.guard.test.ts
  - frontend/src/lib/categories.test.ts
  - frontend/src/lib/categories.ts
  - frontend/src/lib/import.test.ts
  - frontend/src/lib/import.ts
---

## Decided
Client writes that can touch anything (assistant confirm, AI-review batch approval, undo/redo, QIF/OFX/CSV imports, backup restore) call clearAllCache() in `finally`: a request that times out or loses its answer may still have committed, and clearing on a definite 4xx costs only a refetch. A transaction-rule run is the exception: it clears on success and, on failure, only when the outcome is unknown (no response or a 5xx), the same test a bank sync uses.

## Tried and ruled out
Wrapping the rule run in `finally` like the others: a test pins "run keeps the cache when the server refuses, because nothing was written" (a stale fingerprint 409 is common there), and removing that test needs the maintainer's agreement.

## Watch out
isUnknownSyncOutcome is named for bank sync but is the only refusal-vs-unknown helper in the frontend; renaming it into a shared helper is a separate refactor. The balance-cache guard matches clearAllCache() literally in the method body, so a wrapper helper would also need the guard's CLEARS_ALL regex changed.

In the code: frontend/src/lib/transaction-rules-api.ts (run), frontend/src/lib/bank-sync-outcome.ts (isUnknownSyncOutcome), frontend/src/lib/transaction-rules-api.test.ts ("run keeps the cache when the server refuses"), frontend/src/lib/balance-cache.guard.test.ts (CLEARS_ALL).
