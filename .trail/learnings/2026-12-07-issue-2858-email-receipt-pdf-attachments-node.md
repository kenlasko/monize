---
title: "Issue #2858: email receipt PDF attachments, finishing the UI, docs and translations"
author: Node
date: 2026-12-07
branch: claude/issue-2858
cost: { minutes: 47, tokens: 339112 }
touches:
  - backend/src/email-receipts/receipts/email-receipt.view.ts
  - backend/src/email-receipts/receipts/email-receipts.service.spec.ts
  - backend/src/email-receipts/receipts/email-receipts.service.ts
  - backend/test/integration/email-receipt-attachments.integration.spec.ts
  - frontend/src/components/email-receipts/ReceiptPdfAttachments.test.tsx
  - frontend/src/components/email-receipts/ReceiptPdfAttachments.tsx
  - frontend/src/i18n/messages/de/emailReceipts.json
  - frontend/src/i18n/messages/en/emailReceipts.json
  - frontend/src/i18n/messages/es/emailReceipts.json
  - frontend/src/i18n/messages/fr/emailReceipts.json
---

## Decided
- The receipt "card" of the proposal is the email detail dialog (`EmailReceiptDetailDialog`); the attach outcome lives in its own `ReceiptPdfAttachments` section, never for a trade email.
- The list/detail row carries `mailboxAttachPdfs` (a scalar subquery on `email_receipt_mailboxes`, alias `rmb`), because the attach step silently does nothing while the switch is off and "waiting" would be a lie.
- "From email: <subject>" is a `Link` sibling of the attachment row's preview button, to `/email-receipts?tab=emails&email=<id>` (the manager already opens the dialog from `?email=`).

## Tried and ruled out
- Showing "attached once you approve" for every non-applied display state: dismissed/expired/request_missing can never be approved; only `proposed` and `pending_ai` get that line.
- Interpolating the raw status into a fallback sentence: untranslated enum in every locale. Per-status `statusFallback` keys instead.

## Watch out
- The client method is `fetchByUids` (plural, one connection per mailbox run); the original proposal said `fetchByUid`.
- `vitest related` over files that change `types/email-receipts.ts` or `types/attachment.ts` pulls in hundreds of suites and ran past 40 minutes here; run the email-receipts and AttachmentsSection suites directly.
- `src/test/next-body-streams.test.ts` fails locally after `npm ci --ignore-scripts` (the patch-package patch to Next is not applied); not a regression.
