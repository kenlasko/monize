---
title: "Reprocess on an email re-runs delivery matching, and a matched shipping email shows as Tracking without becoming a receipt"
author: Ken
date: 2026-12-19
branch: feat/reprocess-delivery-match
id: l-d4e8093c
scope: repo
status: active
src: agent
touches:
  - backend/src/deliveries/delivery-rescan.ts
  - backend/src/email-receipts/receipts/email-receipt-delivery-rescan.service.ts
  - frontend/src/lib/email-receipts-format.ts
  - docs/specs/delivery-tracking.md
---

## Decided
Ken (2026-12-19): clicking Reprocess on a stored email (single or bulk) also re-runs the delivery match for it. If it now matches a transaction (Ref #, tracking number, receipt link or the sender's payee), the Email Receipts list shows the state "Tracking" and links the row to that transaction.
- Tracking is derived, not stored: the list item carries the matched delivery, and the client shows Tracking over a dead-end receipt state (no profile, could not be read, unmatched, ambiguous, review conflict, ignored, or a dismissed/expired/missing proposal). A live receipt state (pending, proposed, applied, waiting for AI, component) wins.
- The receipt link `email_receipts.transaction_id` is never written for a shipping email: that link makes the email a receipt and invites line-item proposals.
- Reprocess revives a dismissed delivery event (removed, or set aside by Stop tracking). It is the only path that does; automatic passes never rematch a dismissed event (INV-DELIVERY-005 records the exception).
- Bulk Reprocess behaves the same as the row action and shares the run's AI allowance.
- The row actions follow `shownReceiptState`, not the Tracking pill, so a Tracking email keeps "Recognize with AI" and "Prepare a profile".

## Tried and ruled out
A new stored 'tracking' status: it needs a migration, and the receipt pipeline would overwrite it on every reprocess.

In the code: backend/src/deliveries/delivery-rescan.ts, DeliveryScanService.rescanEmail, backend/src/email-receipts/receipts/email-receipt-delivery-rescan.service.ts, frontend/src/lib/email-receipts-format.ts (listedReceiptState, linkedReceiptTransaction), docs/specs/delivery-tracking.md section 13.
