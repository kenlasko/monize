---
title: "A delivery email's promise is told apart by the words around a status, and an opener that also introduces the order itself is never listed bare"
author: Node
date: 2026-12-25
branch: claude/issue-3293
cost: { minutes: 22, tokens: 304073 }
id: l-fc59dddd
scope: repo
status: active
src: agent
touches:
  - backend/src/deliveries/detect/phrases/de.ts
  - backend/src/deliveries/detect/phrases/en.ts
  - backend/src/deliveries/detect/phrases/es.ts
  - backend/src/deliveries/detect/phrases/fr.ts
  - backend/src/deliveries/detect/phrases/hi.ts
  - backend/src/deliveries/detect/phrases/id.ts
  - backend/src/deliveries/detect/phrases/it.ts
  - backend/src/deliveries/detect/phrases/ja.ts
  - backend/src/deliveries/detect/phrases/ko.ts
  - backend/src/deliveries/detect/phrases/language-phrases.spec.ts
---

## Decided
- In transit, out for delivery and delivered are read with the words around them, like the pickup statuses (issue #3293). Order received and ready to ship are not: the next email puts a wrong early status right, a wrong late one stays.
- "You'll receive" (and its equivalents) opens a promise only before a word for an email or an article, never bare. In shipping emails it is said of the order too: "Recibirás tu pedido pronto, ya está en camino".
- A failed delivery ignores a "not" before it ("Nie udała się próba doręczenia") and an opener before a comma ("When we came by, we missed you").

## Tried and ruled out
- Listing "a shipping confirmation" (German, Dutch, Japanese forms too) as wording that reads nothing: it also dropped real notices such as "Hierbij de verzendbevestiging". It needs the receiving verb beside it.
- A bare French "être" as a future: "vient d'être mis en livraison" is a report. Likewise "s'il", which begins "s'il vous plaît".
- Chinese "等" before a noun as "wait until": it is also "and other goods", which have shipped.

## Watch out
- Languages that drop the pronoun have no word for the order after a comma, so a condition runs on into the report. Test both sentences for every new opener.
- Spanish "no" is also the folded "nº", so a negation never stands before a word with a digit.

In the code: backend/src/deliveries/detect/pickup-context.ts, phrases/*.ts (`context.openers`, `context.failed`), shipping-context.spec.ts
