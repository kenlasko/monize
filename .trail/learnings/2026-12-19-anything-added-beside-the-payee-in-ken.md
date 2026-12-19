---
title: "Anything added beside the payee in the register's table row is hidden on phones; the phone card at Normal density keeps it"
author: Ken
date: 2026-12-19
branch: fix/delivery-pill-mobile-compact
id: l-cba6cf87
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/transactions/TransactionRow.tsx
  - frontend/src/components/deliveries/DeliveryStatusBadge.tsx
---

## Decided
Ken (2026-12-19): the delivery status pill pushed the payee name out of the Transactions register on a phone at Compact and Dense, in both Standard and Folio. On a phone the register draws its table row at Compact and Dense and a wrapped card at Normal; the table row's payee cell has no width to spare, so a chip beside the payee there is hidden below `sm` (`max-sm:hidden`), as the brand logo already was. The Normal phone card, where the payee has a line of its own, keeps the chip.

## Watch out
Standard and Folio share the same row component, so a fix there covers both; Pebble has its own list.

In the code: frontend/src/components/transactions/TransactionRow.tsx (payee cell of the tier row; the `wrapped` card), frontend/src/components/deliveries/DeliveryStatusBadge.tsx (`className`).
