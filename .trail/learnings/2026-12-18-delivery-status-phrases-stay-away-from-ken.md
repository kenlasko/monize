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
---

## Decided
- A phrase earns a place in the delivery status tables only if a shop or carrier status email uses it and a promotional subject would not. "delivery today" and "on the way" are left out for that reason: "Free delivery today only" and "More deals on the way" would read as out_for_delivery and in_transit. "on its way" and "arriving today" are status-specific and stay; the spec bans the bare words "shipping" and "delivery".
- When in doubt, leave a phrase out: the AI fallback, asked only when the email has a basis, catches what the rules miss.

## Watch out
- Single-word phrases are the riskiest; the non-English tables should keep only compound or status-specific words (Versandbestätigung, Zustellversuch, awizo, doręczono).
- Each excluded marketing wording gets a "marketing reads nothing" case so a later edit cannot bring it back unnoticed.

In the code:
- backend/src/deliveries/detect/phrases/en.ts
- backend/src/deliveries/detect/read-delivery-status.spec.ts ("marketing reads nothing")
