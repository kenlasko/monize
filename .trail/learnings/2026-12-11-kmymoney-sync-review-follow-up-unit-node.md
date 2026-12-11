---
title: "KMyMoney sync review follow-up: unit-testing the sync over a stand-in manager"
author: Node
date: 2026-12-11
branch: claude/issue-2982
cost: { minutes: 19, tokens: 139016 }
touches:
  - backend/src/import/kmy/sync/kmy-sync-summary.ts
  - backend/src/users/users.service.spec.ts
  - backend/test/integration/kmy-sync.integration.spec.ts
  - docs/system-invariants.md
  - backend/src/import/kmy/__fixtures__/kmy-sync-manager.ts
  - backend/src/import/kmy/sync/kmy-sync-fingerprint.spec.ts
  - backend/src/import/kmy/sync/kmy-sync-mode.spec.ts
  - backend/src/import/kmy/sync/kmy-sync-preview.spec.ts
  - backend/src/import/kmy/sync/kmy-sync-session.spec.ts
  - backend/src/import/kmy/sync/kmy-sync-store.spec.ts
---

## Decided
- The sync modules' unit specs run over `fakeSyncManager` (backend/src/import/kmy/__fixtures__/kmy-sync-manager.ts): `query` answers by the first route whose text the SQL contains, and records calls. __fixtures__ is outside the coverage count.
- Account locks in a sync cover only the differing groups' accounts plus the mapped accounts of rows whose key is not stored (`newRowAccountIds`), in one ascending pass; not every mapped account.
- A category deleted with a reassign target moves its kmy_sync_entities mapping to the target (CategoriesService.remove), like a payee merge.

## Tried and ruled out
- Injecting ScheduledOccurrenceService into the import just to read the next occurrence date: the summary reads the override whose original_date is the cursor, the same rule the service uses, and never an amount.

## Watch out
- Route order matters in fakeSyncManager: a broad match (e.g. "FROM accounts WHERE id = ANY($1) AND user_id") shadows a narrower one listed after it.
- syntheticKmyFile ordinals: Checking is account handle 6, EUR Savings 7; two of its eleven transactions are folded opening balances.
