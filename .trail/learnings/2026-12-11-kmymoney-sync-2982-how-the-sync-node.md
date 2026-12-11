---
title: "KMyMoney sync (#2982): how the sync hooks into writeAll and what to watch"
author: Node
date: 2026-12-11
branch: claude/issue-2982
cost: { minutes: 98, tokens: 826354 }
touches:
  - docs/specs/kmymoney-sync.md
  - backend/src/categories/category-references.ts
  - backend/src/import/kmy/map/kmy-map-file.ts
  - backend/src/import/kmy/sync/kmy-sync-classify.ts
  - backend/src/import/kmy/sync/kmy-sync-keys.spec.ts
  - backend/src/import/kmy/sync/kmy-sync-keys.ts
  - backend/src/import/kmy/sync/kmy-sync-session.ts
  - backend/src/import/kmy/sync/kmy-sync-store.ts
  - backend/src/import/kmy/sync/kmy-sync-update.ts
  - backend/src/import/mny/model/import-source.ts
---

## Decided
- The sync lives in backend/src/import/kmy/sync/. MnyImportService.writeAll calls prepareKmySync before its first write (holdings lock, mode, gate, entity maps, lock + fingerprint of the differing groups only, classify) and finishKmySync before markDataCommitted. Writers see `session.view`, the parsed file with mapped entities and settled groups filtered out; each writer's result is merged with the mapped ids (mergeKmy*).
- sourceId is set on mapped transaction/investment rows in one post-pass (withSourceIds, by handle = KMyMoney transaction ordinal), not in every mapper.
- Balance moves go through applyAccountBalanceDelta (derived-state-writers guard forbids a hand-written current_balance update; its allowlist only shrinks).
- A mapped account is re-parsed in its Monize currency and always included (kmyMappedAccountOptions in the parser service), so preview and job agree.
- A folded opening-balance transaction gets a key with zero rows, so a later upload that no longer folds it does not write it again.

## Tried and ruled out
- Refusing a sync into a closed mapped account: it would block every later sync with a misleading "reopen or rename" message.
- Keying a repeated id as id@postDate for every copy: deleting one copy re-keys the other and duplicates it; only later copies are suffixed.

## Watch out
- KMY_TABLES in test/helpers/kmy-import-harness.ts must clean the kmy_sync_* tables first, or a keyless marker from one case gates the next case's import.
- `npm run test:changed` did NOT run the reference-registry guards (account/category/payee/tag/security/scheduled references, demo-clear); run them by name after a migration adds a foreign key.
- Re-uploading the exact bytes of a first import is still refused at start (content hash); integration tests must vary the bytes per upload.
- trail check flags many keyword false positives on this branch (backup and support-backup files); none reintroduces a ruled-out approach.
