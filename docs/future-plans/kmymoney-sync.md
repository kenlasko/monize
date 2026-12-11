# KMyMoney sync (incremental re-import): plan

> Companion to [`kmymoney-sync-tasks.md`](./kmymoney-sync-tasks.md) (the work packages). The design,
> the truth table, the tables and every message are in `docs/specs/kmymoney-sync.md` ("the spec"); the
> import it extends is `docs/specs/kmymoney-import.md` ("the import spec") and the file format is
> `docs/kmymoney-data-model.md` ("the reference"). Read the spec in full before any work package.
> Re-locate existing code by symbol, never by line.

## Goal

A person who keeps using KMyMoney uploads their whole `.kmy` file again whenever they like. Monize
recognises it by its `kmm-id`, adds the transactions it has not seen, updates the ones KMyMoney changed
that nobody changed in Monize, reports the rest, and deletes nothing (issue #2977).

## Assumptions (restated so a fresh session can execute this)

- The spec is approved before WP1 starts; a WP that finds it wrong stops and reports, and the spec is
  amended first, in its own commit.
- The KMyMoney import is shipped and is the base: `backend/src/import/kmy/` (reader, mappers, parser
  service, controller), the shared pipeline in `backend/src/import/mny/` (`MnyImportService.writeAll`,
  `MnyImportJobService`, the writers, `buildPreview`), and the wizard path in
  `frontend/src/hooks/useImportWizard.ts`, `frontend/src/hooks/useMnyImport.ts` and
  `frontend/src/components/import/MnyReviewStep.tsx`.
- Everything is additive for the Money path: a new optional field or a defaulted parameter, and the
  Money specs run unchanged.
- **One migration**, four tables (spec 4.3), with its RLS policies and `ENABLE ROW LEVEL SECURITY` in
  the same file and `database/schema.sql` in the same commit (`database/CLAUDE.md`), plus the
  backfill of the keyless marker (spec 4.3). No change to an existing table's columns: in particular
  no `kmm-id` column on `import_staged_files`, because the mode, the gate and the content-hash choice
  are all decided inside the job, which re-parses the staged bytes anyway (spec 4.2, 6.3, 6.6). The
  start path (`MnyImportJobService.create`) does not change.
- **No dependency** is added; SHA-256 is `node:crypto`. If a WP finds it needs one, it stops and asks.
- **No new environment variable.**
- No new `withUserContext` / `withSystemContext` call site: everything runs inside the import job's
  existing identity, so `WITH_CONTEXT_ALLOWLIST` does not change.
- i18n: English first and `npm run i18n:pseudo`; every other locale in WP7, the last commit before
  review. Until WP7 the two parity specs (`frontend/src/i18n/messages.parity.test.ts`,
  `backend/src/i18n/locales.parity.spec.ts`) are expected red; nothing else may be.
- Commands as in `AGENTS.md`; run only the specs of the files you changed plus the guards a WP names.
  Database-backed suites run alone. Stage new files (`git add -N`) before any tree-walking guard.
- Commits: Conventional Commits, one logical change with its tests, no emojis, the session's
  `Co-Authored-By` trailer.

## Evidence

- The synthetic fixture `backend/src/import/kmy/__fixtures__/sample-synthetic.xml` carries
  `kmm-id = {00000000-0000-4000-8000-000000000000}` and fix version 12, so it is a sync file as it is.
- The reader already visits every file-level `KEYVALUEPAIRS/PAIR` and keeps only `kmm-baseCurrency`
  (`KmyRawCollector`, the `${R}/KEYVALUEPAIRS/PAIR` case); collecting `kmm-id` beside it is one field.
- `MappedTransaction.handle` and `MappedAccount.key` are built from file ordinals (import spec 4.6), so
  the mapped model has to carry the KMyMoney id (`sourceId`) for keys; the raw model already has it
  (`KmyTransaction.id`, `KmyAccount.id`, `KmyPayee.id`, ...).
- `writeAccountBalances` already skips reused accounts, and `ImportPostProcessingService.run`
  recomputes `current_balance` for `affectedAccountIds` after the commit, so sync balances need no new
  balance path beyond the in-place delta.
- `writeSecurityPrices` upserts with `DO UPDATE`; `writeExchangeRates` already uses `DO NOTHING`.
- `pairShareTransfers` pairs across two KMyMoney transactions (import spec 5.7.4), hence spec 5.6.
- `bank_sync_imported_transactions` is the existing pattern for an import key table (unique key, link
  with `ON DELETE SET NULL`, indexed link column); it is excluded from the backup, which the spec
  deliberately does not copy (spec 9).

## Design in one page

1. **Reader and model** (WP1): `kmm-id` into `KmyFileInfo`; `sourceId` on every mapped account,
   category, payee, tag, security, schedule, transaction and investment row (absent on the Money path);
   the source hash (spec 4.4), pure.
2. **Storage** (WP2): the migration, `schema.sql`, the four entities, RLS buckets, backup export and
   restore, support-backup rules, demo-clear, `ACCOUNT_REFERENCES`, `UsersService.deleteData`.
3. **Classification** (WP3): the fingerprint reader (spec 4.5), the mode resolver (spec 4.2), the pure
   classifier (spec 5.2, 5.3), and the store that reads keys and writes them.
4. **Commit** (WP4): sync mode in `writeAll`: entity maps (spec 6.4), the new-group subset through the
   existing writers, in-place updates (spec 6.2), acknowledgements (spec 5.4), price `DO NOTHING`,
   the gated job and no content hash on a sync job (spec 6.3, 6.6), key recording on a first import,
   result counts.
5. **Preview** (WP5): `KmySyncPreview` in the parse response, from the same classifier.
6. **Frontend** (WP6): the sync panel in the review step, the gated start, the result summary, English
   copy; the website page `website/docs/importing-from-kmymoney.md`.
7. **Translations** (WP7), **e2e** (WP8), **invariants and docs** (WP9).

## Work packages and order

| Phase | Work packages | Needs |
|---|---|---|
| 1 | WP1 reader and model, WP2 storage | the approved spec |
| 2 | WP3 classification | WP1, WP2 |
| 3 | WP4 commit | WP3 |
| 4 | WP5 preview | WP4 |
| 5 | WP6 frontend | WP5 |
| 6 | WP7 translations, WP8 e2e, WP9 invariants and docs | WP6 |

Suggested PR series (one concern each): PR 1 = WP1 + WP2 (inert: keys are recorded by nothing yet);
PR 2 = WP3 + WP4 + WP5 (live on the backend: first imports record keys, a second upload syncs; the
wizard still works and shows nothing new); PR 3 = WP6 to WP9.

## Ground truth

The numbers integration tests assert come from the spec's worked example (5.5) and from the synthetic
fixture's own figures in the import spec (5.7.9 and the reference's section 18), never from the
importer's output.

| Scenario | Expected |
|---|---|
| `sample-synthetic.xml` imported, then uploaded again unchanged | second job: every count 0 except `unchanged`; balances identical |
| Spec 5.5 | Chequing 1769.60; one `new`, one `updated`, one `deletedInKmy`, one `unchanged`; verification difference 2000.00 |
| Spec 5.5 with T...002 edited to -121.00 in Monize first | Chequing 1774.00 (= 1835.00 - 1.00 - 60.00); one `changedInMonize` conflict; a third upload reports nothing |

## Reviewed decisions (allowlist and guard entries this plan adds)

- `ACCOUNT_REFERENCES`: `kmy_sync_entities.account_id` as `part`.
- RLS buckets: the four tables as Direct, through the existing uniform policy.
- Backup: an export query per table; none goes to `INTENTIONALLY_EXCLUDED_TABLES`.
- No other allowlist, baseline or threshold changes. A guard that fires is fixed in the code.

## Out of scope

Everything in the spec's non-goals (spec 1). A later "advance an untouched bill" (spec 12, item 3) is
its own proposal.
