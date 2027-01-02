---
title: "A full-file QIF import runs as the same kind of background job as a Microsoft Money import, and a repeat of the same file needs the person's word"
author: Node
date: 2027-01-02
branch: claude/issue-3520
cost: { minutes: 71, tokens: 523360 }
id: l-38767a18
scope: repo
status: active
src: agent
touches:
  - backend/src/import/qif-import-job.service.spec.ts
  - backend/src/import/qif-import-job.service.ts
  - backend/test/integration/qif-import-job.integration.spec.ts
  - frontend/src/hooks/useQifImport.test.ts
  - frontend/src/hooks/useQifImport.ts
  - frontend/src/i18n/messages/de/import.json
  - frontend/src/i18n/messages/en/import.json
  - frontend/src/i18n/messages/es/import.json
  - frontend/src/i18n/messages/fr/import.json
  - frontend/src/i18n/messages/hi/import.json
---

## Decided
Issue #3520: a large QIF was reported as failed while the server went on and saved it. Ken agreed (on the issue) to reuse the Money import's job table and its one-import-at-a-time slot, to answer the same route with a job instead of counts, and to warn before importing a file with identical contents a second time. Single-account QIF, OFX and CSV stay as plain requests.

In the code: `QifImportJobService`, `source_format = 'qif'`, `importAgain` on `POST /import/qif/multi-account`, polled at `GET /import/qif/jobs/:id`.

## Tried and ruled out
- Widening the job entity's result type to a union: it broke the type-check of the Money and KMyMoney integration specs, so the QIF reader casts instead.
- Stopping the poll when the import page is left: the poll that sees the job end is what drops cached balances, so other pages kept showing figures from before the import. It now runs on off screen until the job ends or the session does.

## Watch out
- The worker is not awaited and keeps the request's own context (identity, timezone, language), so it needs no identity of its own and no allowlist entry.
- The job result is stored as jsonb, which refuses a NUL and half a surrogate pair, in object keys as well as values. Names from the file are used as keys.
- A job whose server died still counts as active for a backup restore or a data delete until something clears it: the import's own requests do, the restore path does not, so that refusal can last up to an hour. This was already so for Money imports.
