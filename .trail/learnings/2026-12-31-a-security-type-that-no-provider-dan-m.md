---
title: "A security type that no provider prices has to be known everywhere prices are fetched, kept, refreshed or shown"
author: Dan M
date: 2026-12-31
branch: fix/gic-review-findings
id: l-3ed0d920
scope: repo
status: active
src: agent
touches:
  - backend/src/securities/price-edit-repair.util.ts
  - backend/src/securities/securities.service.ts
  - backend/src/action-history/action-history.service.ts
  - frontend/src/lib/price-refresh-eligibility.ts
  - frontend/src/lib/price-auto-refresh.ts
  - frontend/src/hooks/usePriceRefresh.ts
---

## Decided
- Stopping the lookups is only half of it. A security that changes into such a type also loses the prices already fetched for it, because its symbol is made up and may be another instrument's. Example: "ABC1" is saved as an ETF by mistake, gets a real fund's closes, and is then corrected to a GIC; the newest close would go on valuing it.
- Only fetched prices go. Typed, imported and trade prices stay, because nothing can supply them again.
- The edit, its undo and its redo all do this in their own transaction, and trade prices are derived again there too. Changing back to a type with online prices loads them after the commit, because a provider call does not belong inside a transaction.
- The client asks one shared helper whether a price refresh can do anything. The manual and the automatic refresh each had a copy of the server's rule, and both missed the new type.
- A control that cannot do anything for the type is hidden, not left to answer "0 updated" or to advise a setting that the form hides.

## Tried and ruled out
- Leaving old prices for the person to delete, as a known gap: undoing a type change reached the same state without anyone noticing.

## Watch out
- A row's source does not say everything a provider left on it. A price typed over a fetched one keeps the provider's adjusted close, and one such row makes a performance chart drop every price without one.
- A type and a currency can change in the same save. Trade prices stored in the old currency are wrong in the new one, on undo and redo as well.
- A security that already had the type before the rule keeps its old fetched prices, because only a change of type clears them.
- For a new type, also look for lists of known types with a label and a colour, such as the allocation widget and its report. A missing entry shows the raw code and fails no test.

In the code: `clearPricesAfterEdit` and `becameGic` in `backend/src/securities/price-edit-repair.util.ts`, `canRefreshPrice` in `frontend/src/lib/price-refresh-eligibility.ts`, INV-GIC-003.
