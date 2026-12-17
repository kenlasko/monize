# KMyMoney sync (incremental re-import): work packages

> Companion to [`kmymoney-sync.md`](./kmymoney-sync.md) (the plan: ground truth and reviewed
> decisions). "The spec" is `docs/specs/kmymoney-sync.md`. The spec's tables are the authority on every
> rule and code, and a WP that finds the spec wrong stops and reports.

## Task graph

| ID | Package | Status |
|---|---|---|
| WP1 | Reader `kmm-id`, `sourceId` on the mapped model, source hash | [x] PR #2983 |
| WP2 | Migration (`20261211020105_kmy_sync_keys.sql`), schema, entities, RLS, backup, support backup, references, wipe | [x] PR #2983 |
| WP3 | Fingerprint, mode resolver, classifier, key store | [x] PR #2983 |
| WP4 | Sync mode in the commit | [x] PR #2983 |
| WP5 | Sync preview | [x] PR #2983 |
| WP6 | Frontend and website page | [x] PR #2983 |
| WP7 | Translations | [x] PR #2983 |
| WP8 | e2e | [ ] |
| WP9 | Invariants INV-IMPORT-005/006, import spec cross-references, READMEs | [x] PR #2983 |

PR #2983 (761edd069) merged WP1 to WP7 and WP9 on the design of PR #2981.

## WP8: e2e

One spec beside `e2e/tests/import-kmy.spec.ts`: import the synthetic file, upload an edited copy
(one transaction added, one edited, one edited in Monize first), and assert the panel's counts and
the register. Grep `e2e/` for any control a WP renamed. `e2e/CLAUDE.md` says how to write and run it;
the panel is `frontend/src/components/import/KmySyncPanel.tsx`.
