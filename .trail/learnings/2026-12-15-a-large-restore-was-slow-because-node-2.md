---
title: "A large restore was slow because it sent one SQL statement per row, and its five-minute limit was the client's, not the server's"
author: Node
date: 2026-12-15
branch: claude/issue-3057
cost: { minutes: 14, tokens: 120331 }
id: l-c9f59931
scope: repo
status: active
replaces: l-eaefa5d2
src: agent
touches:
  - backend/src/backup/restore-plan.spec.ts
  - backend/src/app.module.ts
  - backend/src/backup/backup-restore-database.service.ts
  - backend/src/backup/restore-insert-batches.spec.ts
  - backend/src/backup/restore-insert-batches.ts
  - backend/src/common/db/query-error-logger.spec.ts
  - backend/src/common/db/query-error-logger.ts
  - docs/backend/modules-and-runtime.md
  - docs/backup-restore-contract.md
  - frontend/next.config.js
---

## Decided
Issue #3057 (a 38-minute restore on Windows desktop; the UI gave up at 5 minutes while the backend went on and committed). The time went on round trips: one INSERT per backup row and one Phase-3 UPDATE per deferred reference. Rows now go in multi-row INSERTs, and Phase 3 is one UPDATE ... FROM unnest per 5,000 pairs, with DISTINCT ON keeping the last pair that passes its checks. On PostgreSQL 18, 20,000 transfer rows took 17.5 s before and 2.6 s after. Batching alone does not get a very large restore under 5 minutes, so the waiting limits were removed too: no axios timeout on the restore upload, and the frontend forwards the restore routes with an undici Agent that has no headers or body timeout. The interrupted toast now says the restore may still be running and not to start another. A pollable restore status is still the long-term fix.
A spec that captures what TypeORM's console logger prints strips ANSI control sequences (Node's `stripVTControlCharacters`) before asserting. The logger highlights SQL whenever the terminal supports colour. CI's does and a local run usually does not, so a plain `toContain('INSERT INTO "payees"')` passed locally and failed on CI.

## Tried and ruled out
Passing the undici package's Agent to Node's built-in fetch: Node 24 bundles an older undici, and the call fails with "invalid onRequestStart method". Use the package's own fetch together with its Agent.
Merging duplicate ids in JS before Phase 3: this differs from the per-row loop when the last reference fails the referenced-row check.
A regex such as `/\u001b\[[0-9;]*m/g`: ESLint's `no-control-regex` refuses it.

## Watch out
TypeORM logs a failed query's parameters. A batch INSERT ends in a SQL-comment marker that tells the app's QueryErrorLogger to leave them out; an unmarked statement still logs them.
With multi-row statements a foreign key is checked at the end of each statement, so a missing deferral fails only once a table crosses a batch boundary. Only the schema-reading restore-plan spec catches it.
next.config.js declares serverExternalPackages twice; the second one is the one that takes effect.

In the code: backend/src/backup/restore-insert-batches.ts, backend/src/backup/backup-restore-database.service.ts, backend/src/common/db/query-error-logger.ts, backend/test/integration/restore-batching.integration.spec.ts, frontend/src/lib/large-upload-proxy.ts, frontend/src/lib/proxy-body-limit.ts, frontend/src/lib/backupApi.ts, frontend/next.config.js
Reproduce the CI result locally with `FORCE_COLOR=3 npx jest <spec>`.

In the code: backend/src/common/db/query-error-logger.spec.ts
