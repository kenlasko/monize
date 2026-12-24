---
title: "Emails matched after a purchase is entered are placed oldest first, so a split order keeps its picked-up and shipped parts apart"
author: Ken
date: 2026-12-24
branch: feat/pickup-orders
cost: { minutes: 1, tokens: 1980 }
id: l-735ba879
scope: repo
status: active
src: agent
touches:
  - backend/src/deliveries/deliveries.service.ts
  - backend/src/deliveries/match/choose-delivery.ts
  - backend/src/deliveries/delivery-status.ts
  - docs/specs/pickup-orders.md
  - backend/test/integration/deliveries.integration.spec.ts
---

## Decided
- When a purchase is entered after its emails arrived, all of them are matched in one run. The run chooses the newest events under its cap, but places them oldest first. Later emails depend on earlier ones: a tracked "shipped" email starts its own package only if the order is already known to be ready for pickup, and a later status singles out an order by the package its confirmation started.
- "Ready for pickup" ranks above "delivered". One rule then covers the rest: after an order is ready, both "picked up" and "delivered" mean the person has it. It reads the emails' dates, so it holds in any arrival order.

## Tried and ruled out
- A mirrored rule that keeps a "ready" email apart from a tracked package shipped after it. It costs two extra dates read from each package's events, and a third email defeats it: read newest first, "picked up" starts a package, the tracked "shipped" joins it, and "ready" ends up alone and waiting.
- Reading new mail oldest first as well. The mailbox check spends its limited AI questions as it reads, so on a backlog the newest emails would lose theirs, and an email read once is not asked about again.

## Watch out
- The mailbox check reads newest first by design. A split order whose "ready" and tracked "shipped" emails are first read by the same check, with the purchase already entered, ends as one package.

In the code:
- backend/src/deliveries/deliveries.service.ts (rematchUnmatched), backend/src/deliveries/match/choose-delivery.ts (shipsApartFrom), backend/src/deliveries/delivery-status.ts (countedStatuses)
- docs/specs/pickup-orders.md sections 3, 5 and 10
- backend/test/integration/deliveries.integration.spec.ts ("a purchase entered after a split order's emails ...")
