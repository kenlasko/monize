---
title: Delivery tracking is in backups; a restored event keeps its email only if the restoring user still has it here
author: Ken
date: 2026-12-19
branch: feat/backup-deliveries
cost: { minutes: 40, tokens: 275514 }
id: l-b9f96e37
scope: repo
status: active
src: agent
touches:
  - backend/src/deliveries/delivery-restore.ts
  - backend/src/deliveries/delivery-restore.spec.ts
  - backend/src/backup/restore-references.ts
  - backend/src/backup/restore-wipe.ts
  - backend/src/backup/backup-restore.service.ts
  - docs/specs/delivery-tracking.md
---

## Decided
Ken (2026-12-19): a package's delivery history must not depend on the stored emails still being there. Deleting an email in the app already kept a matched event (`email_receipt_id` is ON DELETE SET NULL); the real dependency was backup/restore, which excluded `deliveries` and `delivery_events` and rebuilt them from the stored emails, so a restore lost every delivery whose emails were deleted, older than the 60-day scan window, or entered by hand.
- Both tables are now exported and restored like any other user table.
- `delivery_events.email_receipt_id` travels as written. The restore keeps it only when the restoring user owns that email on this machine, and only for the first event naming it (the one-event-per-email index). Elsewhere it restores as NULL; an unmatched event left with no email is dropped, as the email-delete paths do.
- After the insert, every restored delivery is recomputed from its events (INV-DELIVERY-001), and only the stored emails with no event are marked unread for the delivery pass.

## Tried and ruled out
Keep rebuilding from the emails: loses history for deleted or old emails, which is what Ken objected to. Putting the email link in CATALOG_REFERENCE_COLUMNS: that check is deployment-wide (no user filter), so a crafted file could link an event to another user's email; a separate OWN_UNEXPORTED_REFERENCE_COLUMNS category with a user-scoped check was added instead.

## Watch out
A backup taken before this change has neither table: it restores with no deliveries and every stored email is read again (the old behaviour). Frontend vitest cannot run on the WSL host (rolldown native binding missing) and the frontend container mounts only frontend/, so restore-labels.contract and website-docs tests fail there for ENOENT; check them on the host with docs:check and a key comparison.

In the code: backend/src/deliveries/delivery-restore.ts (relinkRestoredDeliveryEvents, settleRestoredDeliveries), backend/src/backup/restore-references.ts (OWN_UNEXPORTED_REFERENCE_COLUMNS), backend/src/backup/restore-wipe.ts, backend/src/backup/backup-restore.service.ts phases 2a'' and after phase 3, docs/specs/delivery-tracking.md section 3.
