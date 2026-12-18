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

## Tried and ruled out
- A generic "nothing changed, keep updated_at" trigger: the receipts service's touch (`SET status_reason = status_reason`) relies on a no-op assignment moving updated_at.
