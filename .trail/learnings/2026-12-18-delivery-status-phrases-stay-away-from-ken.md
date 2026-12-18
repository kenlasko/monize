---
title: Delivery status phrases stay away from wording marketing mail uses
author: Ken
date: 2026-12-18
branch: feat/delivery-tracking
id: l-a08eba1a
scope: repo
status: active
src: agent
touches:
  - backend/src/transactions/transactions.service.spec.ts
  - backend/src/transactions/transactions.service.ts
  - backend/src/deliveries/detect/phrases/en.ts
  - backend/src/deliveries/detect/read-delivery-status.spec.ts
  - backend/src/bank-sync/bank-sync-writer.service.spec.ts
  - backend/src/bank-sync/bank-sync-writer.service.ts
  - backend/src/deliveries/delivery-scan.module.ts
  - backend/src/deliveries/delivery-scan.service.spec.ts
  - backend/src/deliveries/delivery-scan.service.ts
  - backend/src/deliveries/delivery-status-ai.service.spec.ts
---

## Decided
- A phrase earns a place in the delivery status tables only if a shop or carrier status email uses it and a promotional subject would not. "delivery today" and "on the way" are left out for that reason: "Free delivery today only" and "More deals on the way" would read as out_for_delivery and in_transit. "on its way" and "arriving today" are status-specific and stay; the spec bans the bare words "shipping" and "delivery".
- When in doubt, leave a phrase out: the AI fallback, asked only when the email has a basis, catches what the rules miss.
- Writing the delivery pass's scan mark on a stored email must not move the email's `updated_at`. Two readers key on it: the bulk reprocess runs (`processBatch` / `reprocessSelection`) take each email once per run by `updated_at < since`, and a run spans several client calls without the poll lease, so a scan mid-run would silently drop emails from it; and the profile "reprocess N emails" count treats an email updated after its profile as already read by that profile.
- Fixed in the trigger, not in the writer: the email_receipts updated_at trigger carries `WHEN (OLD.delivery_scanned_at IS NOT DISTINCT FROM NEW.delivery_scanned_at)`.
- Every delivery writer locks in one order: the target transaction FOR KEY SHARE, then its deliveries (one ORDER BY id FOR UPDATE), then the email FOR UPDATE, then events. The scan reads and matches the email unlocked, then locks and re-checks delivery_scanned_at and the receipt link.
- A replace (bank sync replacing a hand-entered row, import duplicate "replace") holds the old row's deliveries and events inside the delete's own lock and writes them back on the new row after it exists, keeping their ids.
- The rematch after a transaction write is debounced per user and runs after the write under the owner's withUserContext, like the net-worth recalc; the poll's full 45-day rematch catches up a timer lost with its pod.

## Watch out
- Single-word phrases are the riskiest; the non-English tables should keep only compound or status-specific words (Versandbestätigung, Zustellversuch, awizo, doręczono).
- Each excluded marketing wording gets a "marketing reads nothing" case so a later edit cannot bring it back unnoticed.

In the code:
- backend/src/deliveries/detect/phrases/en.ts
- backend/src/deliveries/detect/read-delivery-status.spec.ts ("marketing reads nothing")
- The condition holds only while the scan mark is written alone; the deliveries module guard keeps `delivery_scanned_at` the only email_receipts column that module writes.
- The integration harness rebuilds updated_at triggers from schema.sql by regex; it reads an optional `WHEN (...)` without nested parentheses. A trigger line it cannot parse installs no trigger, and a "keeps updated_at" test then passes vacuously, so the test also asserts the touch still stamps.

- database/migrations/20261218183406_delivery_tracking.sql, database/schema.sql (update_email_receipts_updated_at)
- backend/src/deliveries/delivery-recorder.ts (markDeliveryScanned), backend/src/deliveries/deliveries.guard.spec.ts
- backend/test/helpers/rls-setup.ts (updatedAtTriggers), backend/test/integration/deliveries.integration.spec.ts
- A new path that deletes or replaces a transaction with deliveries must carry them (or the joint-move refusal style) or the email events vanish while the emails stay scanned.
- Restore clears deliveries and scan marks so the next poll re-reads the mailbox; only hand-entered statuses are lost.

- backend/src/deliveries/delivery-recorder.ts (lock order header), delivery-match-target.ts, delivery-carry-over.ts, delivery-rematch-scheduler.ts, delivery-email-disposal.ts (forgetDeliveriesForRestore, deleteUnmatchedEventsOfEmails)
- docs/concurrency-and-idempotency.md (delivery lock row)

## Tried and ruled out
- A generic "nothing changed, keep updated_at" trigger: the receipts service's touch (`SET status_reason = status_reason`) relies on a no-op assignment moving updated_at.
- Locking the email first in the scan: a transaction delete locks the transaction and then, through ON DELETE SET NULL on email_receipts.transaction_id, the same email; strategy 2 (receipt link) makes the two meet in opposite orders, a reproduced deadlock.
- Moving deliveries to the new row before deleting the old one: the import's replacement takes the deleted row's bank id under a unique index, so it cannot exist before the delete.
- Awaiting the rematch inside the save: up to 200 events, ~6-8 statements each, added seconds to every save for heavy users.
