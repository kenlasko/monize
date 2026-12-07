---
title: "Issue #2858: email receipt PDF attachments proposal (F4) and the stale upstream gate"
author: Node
date: 2026-12-06
branch: claude/issue-2858
cost: { minutes: 5, tokens: 112718 }
touches:
  - docs/future-plans/email-receipt-attachments-tasks.md
  - docs/future-plans/email-receipt-attachments.md
  - docs/future-plans/email-receipts-tasks.md
  - docs/future-plans/email-receipts.md
---

## Decided
- F4 (PDF attachments + source-email link after approval) is written as a proposal only: docs/future-plans/email-receipt-attachments.md plus its -tasks.md; implementation waits on Q1-Q5 in its section 9.
- Recommended source of bytes: re-read the message by (uid_validity, uid) after approval inside the poll lease, write each PDF through AttachmentsService.create with a deterministic operationId (idempotent via uq_attachments_upload_request) and a precondition re-checking the request is still applied. No staged byte store, no ai/actions change.
- The source-email link needs no column on transactions: readEnrichedBy (receipts/receipt-links-view.ts) already reads the applied request's email.
- The email-receipts-tasks.md upstream gate was stale: the feature is on main since PR #1497; rewritten.

## Tried and ruled out
- Fetching IMAP inside the /ai/actions/confirm transaction: network I/O under ledger locks, approval blocked by mailbox outages.
- A source_email_receipt_id column on transactions (the design's old 10a idea): duplicates the applied request and dangles the same way.

## Watch out
- The design's 10a said PDFs go "through shardedSegments": wrong, attachments go through the storage provider (local provider shards internally).
- pdf_parts null (pre-feature receipts) must mean "never attach", [] means "no PDFs".
- Default EMAIL_RECEIPTS_MAX_MESSAGE_BYTES is 2 MB, so a large-PDF email is skipped at ingestion before any of this applies.
- Fresh worktree: backend needs npm ci --ignore-scripts before running doc-paths.spec.ts.
