---
title: "KMyMoney sync: decisions revised in review (gate in the job, keyless marker, fingerprint without payee_name)"
author: Node
date: 2026-12-11
branch: claude/issue-2977
cost: { minutes: 7, tokens: 78931 }
touches:
  - docs/future-plans/kmymoney-sync-tasks.md
  - docs/future-plans/kmymoney-sync.md
  - docs/specs/kmymoney-sync.md
---

## Decided
- Supersedes part of the earlier sync-design learning: sync jobs are NOT exempt from the start-time committed-bytes refusal. The start has no kmm-id (nothing about the file is stored with the staged bytes), so the mode, the previous-import gate and whether to record content_sha256 are all decided inside writeAll's transaction; markDataCommitted gets a parameter so a sync records no hash.
- The gate uses a keyless marker (kmy_sync_files row with NULL kmm_file_id, one per user via a partial unique index), backfilled by the migration for users with a committed KMyMoney job and deleted by the wipe.
- Fingerprint leaves out payee_name (PayeesService rename rewrites it on every row) but keeps payee_id, category_id and tags, so merges make later KMyMoney edits conflicts.
- Balance moves by contribution(new) - contribution(old); VOID and future-dated (todayYMD) rows contribute 0.

## Tried and ruled out
- Deciding the gate from import_jobs: the wipe keeps job history (releaseCommittedContent only clears content_sha256).
- A kmm-id column on import_staged_files: possible, but unnecessary because the job re-parses the staged bytes.

## Watch out
- A transfer split creates a far row in the other account (transaction_splits.linked_transaction_id); it is part of the group and must move with an update.
- Lock only the groups whose source hash differs, in the order holdings advisory, accounts, transactions, splits.
