---
title: "Emails matched after a purchase is entered are placed oldest first, so a split order keeps its picked-up and shipped parts apart"
author: Ken
date: 2026-12-24
branch: feat/pickup-orders
cost: { minutes: 54, tokens: 373493 }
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
  - website/docs/images/deliveries-register.light.png
  - website/docs/images/deliveries-register.png
  - website/docs/images/deliveries-stepper.light.png
  - website/docs/images/deliveries-stepper.png
  - website/docs/images/deliveries-tab.light.png
---

## Decided
- When a purchase is entered after its emails arrived, all of them are matched in one run. The run chooses the newest events under its cap, but places them oldest first. Later emails depend on earlier ones: a tracked "shipped" email starts its own package only if the order is already known to be ready for pickup, and a later status singles out an order by the package its confirmation started.
- "Ready for pickup" ranks above "delivered". One rule then covers the rest: after an order is ready, both "picked up" and "delivered" mean the person has it. It reads the emails' dates, so it holds in any arrival order.
- "Ready for pickup" also appears in promises ("we'll email you when it is..."), denials, offers and notes to a carrier. The words just before and after the phrase decide which it is, from a short list per language. This applies only to the three pickup statuses; the older statuses read as they did.
- A short line above a line that starts with a capital ends its sentence. HTML emails lose their full stops when turned into text, so "Call us if you need help" directly above the real news would otherwise turn it into a condition.
- A "ready" email that carries no tracking or order number goes to the shop's open order, never to one already delivered.

## Tried and ruled out
- A mirrored rule that keeps a "ready" email apart from a tracked package shipped after it. It costs two extra dates read from each package's events, and a third email defeats it: read newest first, "picked up" starts a package, the tracked "shipped" joins it, and "ready" ends up alone and waiting.
- Reading new mail oldest first as well. The mailbox check spends its limited AI questions as it reads, so on a backlog the newest emails would lose theirs, and an email read once is not asked about again.
- Listing every conditional sentence as a phrase. It grew to thousands of entries and a review still found new promises, Spanish, Italian, Portuguese and Polish negations, and "by UPS" read as waiting for the person.
- Ending a sentence at every line break. Plain text emails wrap mid-sentence, so "we will email you when / your order is ready" became a false pickup.
- Offering delivered orders as candidates for a "ready" email. A finished order beside a new one is the usual case, so most such emails would end up unmatched.

## Watch out
- The mailbox check reads newest first by design. A split order whose "ready" and tracked "shipped" emails are first read by the same check, with the purchase already entered, ends as one package.

In the code:
- backend/src/deliveries/deliveries.service.ts (rematchUnmatched), backend/src/deliveries/match/choose-delivery.ts (shipsApartFrom), backend/src/deliveries/delivery-status.ts (countedStatuses)
- docs/specs/pickup-orders.md sections 3, 5 and 10
- backend/test/integration/deliveries.integration.spec.ts ("a purchase entered after a split order's emails ...")
- A false "ready" costs more than a missed one: it outranks delivered, so a later "delivered" then counts as picked up. When in doubt a wording reads nothing and the AI fallback decides.
- Hindi, and parts of Korean, Turkish, Vietnamese and Japanese, have not been checked by a native speaker.

- backend/src/deliveries/detect/pickup-context.ts, the `context` of each table in backend/src/deliveries/detect/phrases/
- docs/specs/pickup-orders.md sections 4, 5 and 10
