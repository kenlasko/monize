# KMyMoney sync (incremental re-import): plan

> Companion to [`kmymoney-sync-tasks.md`](./kmymoney-sync-tasks.md) (the work packages). The design,
> the truth table, the tables and every message are in `docs/specs/kmymoney-sync.md` ("the spec"); the
> import it extends is `docs/specs/kmymoney-import.md` ("the import spec") and the file format is
> `docs/kmymoney-data-model.md` ("the reference").

Status: **built except WP8.** Merged in PR #2983 (761edd069, 2026-12-11) on the design of PR #2981:
WP1 to WP7 and WP9 are done. Only WP8, the end-to-end spec, remains. The spec carries the design; this
plan keeps only what the spec does not: the ground truth the tests assert and the reviewed decisions.

## Goal

A person who keeps using KMyMoney uploads their whole `.kmy` file again whenever they like. Monize
recognises it by its `kmm-id`, adds the transactions it has not seen, updates the ones KMyMoney changed
that nobody changed in Monize, reports the rest, and deletes nothing (issue #2977).

## Ground truth

The numbers integration tests assert come from the spec's worked example (5.5) and from the synthetic
fixture's own figures in the import spec (5.7.9 and the reference's section 18), never from the
importer's output. The two rows below are not in the spec; the worked example's own row is spec 5.5.

| Scenario | Expected |
|---|---|
| `sample-synthetic.xml` imported, then uploaded again unchanged | second job: every count 0 except `unchanged`; balances identical |
| Spec 5.5 with T...002 edited to -121.00 in Monize first | Chequing 1774.00 (= 1835.00 - 1.00 - 60.00); one `changedInMonize` conflict; a third upload reports nothing |

## Reviewed decisions (allowlist and guard entries this plan adds)

- `ACCOUNT_REFERENCES`: `kmy_sync_entities.account_id` as `part`.
- RLS buckets: the four tables as Direct, through the existing uniform policy.
- Backup: an export query per table; none goes to `INTENTIONALLY_EXCLUDED_TABLES`.
- No other allowlist, baseline or threshold changes. A guard that fires is fixed in the code.

## Out of scope

Everything in the spec's non-goals (spec 1). A later "advance an untouched bill" (spec 12, item 3) is
its own proposal.
