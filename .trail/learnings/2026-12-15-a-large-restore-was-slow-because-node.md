---
title: "A large restore was slow because it sent one SQL statement per row; it now batches, and the five-minute client limit is a separate follow-up"
author: Node
date: 2026-12-15
branch: claude/issue-3057
cost: { minutes: 35, tokens: 264699 }
id: l-eaefa5d2
scope: repo
status: active
src: agent
touches:
  - backend/src/backup/restore-insert-batches.spec.ts
  - backend/src/backup/restore-insert-batches.ts
  - backend/test/integration/restore-batching.integration.spec.ts
  - docs/backup-restore-contract.md
  - backend/src/backup/backup-restore-database.service.ts
  - backend/src/backup/backup.service.spec.ts
  - backend/src/backup/restore-plan.spec.ts
  - docs/backend/backup.md
  - backend/test/integration/zz-bench-3057.integration.spec.ts
  - frontend/src/lib/backupApi.ts
---

## Decided
Issue #3057 (38-minute restore on Windows desktop, client gave up at 5 minutes): the time was round trips, one INSERT per backup row plus one Phase-3 UPDATE per deferred reference. Rows now go in multi-row INSERTs (consecutive rows with one column list, at most 65,535 params / 1,000 rows / ~1 MiB of values) and Phase 3 uses one `UPDATE ... FROM (SELECT DISTINCT ON (u.id) ... FROM unnest($1::uuid[], $2::uuid[]) WITH ORDINALITY ...)` per 5,000 pairs. On PostgreSQL 18 over loopback, 20,000 transfer rows went from 17.5 s to 2.6 s. The UI and timeout part (client axios 300 s, and undici's default 300 s headersTimeout in the large-upload proxy) was left for a separate PR, because it needs a design choice: raise the timeouts, or add a restore status the client can poll.

## Tried and ruled out
Merging duplicate ids in JS before Phase 3 (keep the last pair): this differs from the per-row loop when the last pair fails the referenced-row check (accounts.institution_id). The order and the check are resolved in SQL instead.
Building every prepared row of a table before batching: this holds the table twice next to the parsed document. The batcher takes a generator.

## Watch out
With multi-row statements, a non-deferred foreign key is checked at the end of each statement, so a missing DEFERRED_FK_COLUMNS entry fails only when a table crosses a batch boundary. Only restore-plan.spec.ts, which reads the schema, finds it.
TypeORM logs a failed query's parameters (logging: ["error"]), so a failing batch logs up to ~1 MiB of rows. A parameter-free query-error logger would be app-wide.

In the code: backend/src/backup/restore-insert-batches.ts, backup-restore-database.service.ts (insertRows, restoreDeferredFkColumns), test/integration/restore-batching.integration.spec.ts, frontend/src/lib/backupApi.ts (timeout 300000), frontend/src/lib/large-upload-proxy.ts (fetch with no dispatcher).
