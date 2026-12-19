---
title: "An email Monize links to a delivery always says Tracking in Email Receipts, linked automatically and kept until a person unlinks it"
author: Ken
date: 2026-12-19
branch: feat/reprocess-delivery-match
id: l-7e581dc8
scope: repo
status: active
replaces: l-d4e8093c
src: agent
touches:
  - backend/src/deliveries/delivery-rescan.ts
  - backend/src/email-receipts/receipts/email-receipt-delivery-rescan.service.ts
  - frontend/src/lib/email-receipts-format.ts
  - frontend/src/components/email-receipts/ReceiptStateBadge.tsx
  - docs/specs/delivery-tracking.md
---

## Decided
Ken (2026-12-19): Email Receipts must acknowledge every email that is used to track a transaction's delivery, and the link is automatic and permanent.
- Automatic: the delivery pass at each poll, the rematch after a transaction write, and Reprocess (single or bulk) all match an email by tracking number, receipt link, Ref # or sender payee. Reprocess also revives a dismissed event; nothing automatic does (INV-DELIVERY-005).
- Acknowledged: an email whose event is on a delivery always shows the Tracking pill and links to the tracked transaction. Tracking replaces a dead-end receipt state; beside a receipt state that still matters (applied, waiting, component) both pills show. The acknowledgement is never hidden.
- Permanent: the link is the delivery event row itself, so it lasts until a person removes the event, stops tracking, moves the event, or deletes the transaction. Reprocess leaves an event that is already on a delivery alone.
- The receipt link `email_receipts.transaction_id` is never written for a shipping email: that link makes the email a receipt and invites line-item proposals.
- The row actions follow `shownReceiptState`, not the Tracking pill.

## Tried and ruled out
Showing Tracking only over dead-end receipt states (the first build): an applied order confirmation that also fed a delivery then said nothing about tracking. A new stored 'tracking' status: it needs a migration, and the receipt pipeline would overwrite it on every reprocess.

In the code: backend/src/deliveries/delivery-rescan.ts, DeliveryScanService.rescanEmail, backend/src/email-receipts/receipts/email-receipt-delivery-rescan.service.ts, frontend/src/lib/email-receipts-format.ts (listedReceiptState, linkedReceiptTransaction), frontend/src/components/email-receipts/ReceiptStateBadge.tsx, docs/specs/delivery-tracking.md sections 10 and 13.
