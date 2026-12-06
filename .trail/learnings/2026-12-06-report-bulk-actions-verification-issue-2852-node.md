---
title: Report bulk actions verification (issue 2852)
author: Node
date: 2026-12-06
branch: claude/issue-2852
cost: { minutes: 15, tokens: 154298 }
touches:
  - docs/future-plans/report-bulk-actions-tasks.md
  - frontend/src/app/transactions/page.test.tsx
  - frontend/src/components/transactions/ReportBulkReview.test.tsx
  - backend/src/transactions/report-bulk-preview.spec.ts
  - backend/src/transactions/transactions.controller.spec.ts
  - backend/src/transactions/transactions.service.spec.ts
  - backend/test/integration/report-bulk-actions.integration.spec.ts
  - docs/specs/report-bulk-actions.md
---

## Decided
- The report bulk path (report-bulk-preview.ts, TransactionsService.previewReportBulk / confirmedReportPostings, the two preview routes) had no unit coverage before #2852; it now has report-bulk-preview.spec.ts, a "report-scoped bulk actions" describe in transactions.service.spec.ts and a controller case. The service tests capture the reader handed to TransactionBulkUpdateService and call it with a stub manager whose `query` returns preview rows.
- Every spec fixture in docs/specs/report-bulk-actions.md now has an integration case in report-bulk-actions.integration.spec.ts, including a stale combined category+status edit that must write neither field and ordinary (unscoped) bulk actions that need no digest and refuse a stray one.
- No production defect was found; the server rechecks the digest under the write's locks for both delete and update.

## Tried and ruled out
- Treating trail check hits on these spec files as real: they are word-overlap matches against unrelated investment-charges learnings.

## Watch out
- A category-only report update deliberately skips the review and the digest (updatesParent is false); a parent edit with no partial split also needs no digest. Only a partial split or a supplied digest forces the comparison.
- Integration locally: postgres:18-alpine with DATABASE_* env vars matching ci.yml (user monize_test / test_password) on a spare port; `npm run test:integration -- <pattern>`.
- The page discards a review via two guards on selectionKey (the setReportReview(null) line and the render condition); the page test was checked to fail with both removed; either one alone may still hide a stale review.
