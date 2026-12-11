# KMyMoney sync (incremental re-import): work packages

> Companion to [`kmymoney-sync.md`](./kmymoney-sync.md) (the plan: assumptions, evidence, order,
> ground truth). "The spec" is `docs/specs/kmymoney-sync.md`. Each work package (WP) is one implementer
> session; the spec's tables are the authority on every rule and code, and a WP that finds the spec
> wrong stops and reports.

## How to use this list

- Commands run from the layer directory. While developing: backend `npm run test:unit -- <pattern>`
  and, where named, `npm run test:integration -- <pattern>` (alone, never beside another
  database-backed suite); frontend `npm run test -- <pattern>`. Before each commit: backend
  `npm run lint && npx tsc --noEmit && npm run typecheck`; frontend
  `npm run lint && npm run type-check && npm run i18n:check`. After a migration:
  `npm run migration:lint:test && npm run migration:lint`, `scripts/verify-schema.sh`,
  `node scripts/check-migration-prefixes.mjs`. After docs: `node scripts/check-docs-manifests.mjs` and
  `npm run test:unit -- doc-paths instruction-files source-comment-paths` in `backend/`.
- **Stage new files (`git add -N`) before running any guard.**
- **Deployment classes.** none: docs or tests only. inert: nothing an upload reaches. live: changes
  what an upload does.

## Task graph

| ID | Package | Depends on | Class | Status |
|---|---|---|---|---|
| WP1 | Reader `kmm-id`, `sourceId` on the mapped model, source hash | spec | inert | [ ] |
| WP2 | Migration, schema, entities, RLS, backup, support backup, references, wipe | spec | inert | [ ] |
| WP3 | Fingerprint, mode resolver, classifier, key store | WP1, WP2 | inert | [ ] |
| WP4 | Sync mode in the commit | WP3 | live (backend) | [ ] |
| WP5 | Sync preview | WP4 | live (backend) | [ ] |
| WP6 | Frontend and website page | WP5 | live | [ ] |
| WP7 | Translations | WP6 | none | [ ] |
| WP8 | e2e | WP6 | none | [ ] |
| WP9 | Invariants INV-IMPORT-005/006, import spec cross-references, READMEs | WP4 | none | [ ] |

---

## WP1: reader and model

**Edit.**
- `backend/src/import/kmy/model/kmy-raw.ts`: `KmyFileInfo.fileId: string | null` (spec 4.1).
- `backend/src/import/kmy/reader/kmy-raw-collector.ts`: collect `kmm-id` beside `kmm-baseCurrency`,
  normalised (braces stripped, lowercased, 8-4-4-4-12 hex or null).
- `backend/src/import/mny/model/mny-import-model.ts`: optional `sourceId?: string` on `MappedAccount`,
  `MappedCategory`, `MappedPayee`, `MappedTag`, `MappedSecurity`, `MappedBill`, `MappedTransaction`,
  `MappedInvestmentTransaction`; set by every KMyMoney mapper (the synthesized cash side
  `<id>#cash`), never by the Money mappers.
- New `backend/src/import/kmy/sync/kmy-sync-source-hash.ts`: `kmySourceHash(transaction, version)`,
  canonical form version 1 exactly as spec 4.4.

**Tests.** The collector specs (a file with and without `kmm-id`, a malformed one reads null); one case
per mapper that `sourceId` is the raw id; a new `kmy-sync-source-hash.spec.ts` covering spec 11's hash
row. The Money mapper specs run unchanged.

**Observe.** No behaviour change: the import writes exactly what it did.

## WP2: storage

**Edit.**
- New migration `database/migrations/<UTC timestamp>_kmy_sync_keys.sql` (prefix from
  `date -u +%Y%m%d%H%M%S`): the four tables of spec 4.3 with their indexes, check constraints,
  `CREATE POLICY` (Direct, the uniform `user_id` form with the `(SELECT app_current_user_id())`
  initplan) and `ENABLE ROW LEVEL SECURITY`; the partial unique index for the keyless marker; and the
  marker's backfill, one `INSERT ... SELECT DISTINCT user_id FROM import_jobs WHERE source_format =
  'kmy' AND data_committed ... ON CONFLICT DO NOTHING`; idempotent throughout. The same tables and
  indexes in `database/schema.sql` (the backfill is data, so it is not).
- New entities under `backend/src/import/kmy/sync/entities/`, registered with the import module.
- `backend/src/accounts/account-references.ts`: `kmy_sync_entities.account_id` as `part`. Check whether
  the categories, payees, tags, securities and scheduled-transactions deletes have a reference
  registry of their own and classify the new column there the same way.
- `backend/src/backup/export-table-queries.ts`: an export query per table; the restore inserts them
  after the rows they reference. `backend/src/backup/support-backup/support-backup-rules.ts`: spec 9.
- `backend/src/database/demo-clear.ts`: the four tables.
- `UsersService.deleteData`: delete the four tables (children first) with the rest, the keyless
  marker included.

**Tests.** `npm run test:integration -- rls-enforcement`, `-- backup-restore`, `-- support-backup`
(each alone); the migration lints; `scripts/verify-schema.sh`; an integration case for the backfill
(spec 11).

**Observe.** The tables exist, are empty, and every guard is green without an allowlist change beyond
the plan's "Reviewed decisions".

## WP3: classification

**Edit (new files under `backend/src/import/kmy/sync/`).**
- `kmy-sync-fingerprint.ts`: `fingerprintKmySyncGroup(manager, rowIds)` (spec 4.5), numerics and dates
  read as text, no `payee_name`, split `kind` and `linked_transaction_id` included.
- `kmy-sync-mode.ts`: `resolveKmySyncMode(manager, userId, fileId, options)` (spec 4.2): the sync
  file for the `kmm-id`, the keyless marker, the job's `wipeExistingData`, and from them the mode and
  whether the job is gated (spec 6.3). It never reads `import_jobs`.
- `kmy-sync-classify.ts`: `classifyKmySync(...)`, pure, spec 5.2 and 5.3; returns per-transaction
  outcomes and the summaries of spec 7.
- `kmy-sync-store.ts`: read keys, source hashes, linked-row counts and entity maps for a sync file
  without reading transaction rows (spec 5.1); take the locks of spec 6.2 for the differing groups only,
  in its order (holdings advisory lock, accounts ascending, transactions ascending, splits ascending);
  insert keys and rows, including a transfer split's far row (spec 3); refresh or acknowledge a key;
  set and clear `source_deleted_at`; insert the keyless marker.

**Tests.** `kmy-sync-classify.spec.ts`: one case per row of spec 5.2, plus shape cases for 5.3. A new
`backend/test/integration/kmy-sync.integration.spec.ts` for the fingerprint (spec 11) and the store.

## WP4: commit

**Edit.** `MnyImportService.writeAll` / `runImport` and `MnyImportJobService`, gated on
`parsed.sourceFormat === "kmy"`, the Money path untouched:
- resolve the mode inside the write transaction; a gated job throws the non-retryable
  `KmySyncNeedsStartFreshError` before any write (spec 6.3, errorKey `kmySyncNeedsStartFresh`,
  `importAlongside` on `MnyImportOptionsDto`); the start path is untouched;
- entity maps before the reference writers (spec 6.4); writers see only unmapped entities;
- lock and classify (spec 5.1); write `new` groups through the existing writers (spec 6.1), with the
  straddling-transfer rule (spec 5.6);
- in-place updates (spec 6.2) in a new `kmy-sync-update.ts`: the far rows of transfer splits, and
  balance moves as the rounded change in contribution (`LEDGER_MOVEMENT_PREDICATE`, `todayYMD()`),
  each through the atomic `UPDATE`;
- acknowledgements and `source_deleted_at` (spec 5.4);
- prices `DO NOTHING` in sync mode (a parameter on `writeSecurityPrices`), payee extras and loans for
  new entities only, closures for new accounts only, opening-balance report (spec 6.5);
- keys recorded on a first import too; the keyless marker on an import without keys; a parameter on
  `markDataCommitted` so a sync job records no `content_sha256` (spec 6.6);
- the counts and lists on `MnyImportResult`.

**Tests.** `kmy-sync.integration.spec.ts`: every integration row of spec 11 that does not need the
preview, including the plan's ground-truth table, the two-connection case and the failpoint retry.
The existing `mny-import.service.spec.ts`, `mny-import-job.service.spec.ts` and the Money integration
specs run unchanged.

## WP5: preview

**Edit.** `KmySyncPreview` (spec 7) on `MnyPreview`, filled by the KMyMoney parse path from the same
classifier over a read (no lock); the lists capped at 200, sorted by date then account.

**Tests.** Parser service spec cases for each mode; an integration case that preview counts equal
commit counts when nothing changes in between.

## WP6: frontend

**Edit.** The types in `frontend/src/types/`; a new `KmySyncPanel` component in
`frontend/src/components/import/` shown by `MnyReviewStep` in sync mode; the gated start in the
review step (start fresh pre-ticked, "import alongside" as the alternative); the sync counts and lists
in the result; English copy in the `import` namespace; numbers through `useNumberFormat()`. The
website page `website/docs/importing-from-kmymoney.md` gets a "Syncing again" section; screenshots in
the same PR (`website/README.md`).

**Tests.** A spec for the panel, and cases in the review-step and hook specs for the gated start.

## WP7: translations

Every locale for every new key, backend and frontend; `npm run i18n:pseudo`; both parity specs green.

## WP8: e2e

One spec beside `e2e/tests/import-kmy.spec.ts`: import the synthetic file, upload an edited copy
(one transaction added, one edited, one edited in Monize first), and assert the panel's counts and
the register. Grep `e2e/` for any control a WP renamed.

## WP9: invariants and docs

`docs/system-invariants.md`: INV-IMPORT-005 and INV-IMPORT-006 (spec 8) with the status the tests
earned and their rows in the `docs/verification-contract.md` matrix (`invariant-catalog-parity.spec.ts`), and INV-IMPORT-002's residual updated for KMyMoney. `docs/specs/kmymoney-import.md`: the
non-goal "merging into a populated profile with transaction-level dedupe" (which already points to the
sync spec) is reworded to say the sync ships.
`backend/src/import/kmy/README.md`: the `sync/` directory.
