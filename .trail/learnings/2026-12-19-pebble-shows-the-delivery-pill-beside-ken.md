---
title: Pebble shows the delivery pill beside the payee and as Delivery in the side panel
author: Ken
date: 2026-12-19
branch: fix/pebble-delivery-status
cost: { minutes: 12, tokens: 52811 }
id: l-545d2759
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/transactions/variants/PebbleRegister.tsx
  - frontend/src/components/transactions/TransactionList.pebbleDeliveries.test.tsx
---

## Decided
Cause: PebbleRegister draws its own rows (PebbleRow) and never goes through TransactionRow, so it did not inherit the DeliveryStatusBadge the delivery feature added to TransactionRow. The data was already there: the list payload carries deliveryCount / deliveryDeliveredCount / deliveryStatus.
The Pebble row shows DeliveryStatusBadge on the name line, gated on rowHasDeliveries, at every width (Pebble gives the payee its own line on a phone, so the tier row's max-sm:hidden does not apply). The Inspector lists it as a PebbleInspectorRow captioned with the existing deliveries.title key ("Delivery"), so no new strings.
The name line became a flex row: payee truncates, the scheduled and delivery pills are shrink-0, the memo is flex-1 basis-0 so it only takes what is left. Inline in one truncating span (how ScheduledRowBadge sat before) a long payee clipped the pill.
Badge carries its own fill and ink, so it reads on the inked inspected row in light and dark without an onInk variant.

## Tried and ruled out
A source-scanning guard that every register variant renders DeliveryStatusBadge: there are two transaction register renderers, a name-presence scan passes on an import drawn in the wrong place, and the behaviour tests pin both; skipped.
Drawing the pill on the phone's category/status line: the category would get almost no width.

## Watch out
The memo text keeps its leading ' · ' (collapsed at the start of its flex item) because a uiStyles test looks for ' · ' in the row text.
