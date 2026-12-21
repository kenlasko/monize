---
title: "An interactive tour step that sends the reader into a page or dialog has to survive the page's load, the tour's overlay and Back"
author: Ken
date: 2026-12-21
branch: feat/getting-the-most-interactive
cost: { minutes: 18, tokens: 67270 }
id: l-7a3e91c2
scope: repo
status: active
src: agent
touches:
  - frontend/src/lib/tours/navigation.ts
  - frontend/src/lib/tours/requirements.ts
  - frontend/src/lib/tours/types.ts
  - frontend/src/lib/tours/definitions/getting-the-most.ts
  - frontend/src/components/tours/TourHost.tsx
  - frontend/src/components/settings/payee-lookup/GooglePlacesConfigModal.tsx
  - docs/frontend/ui-conventions.md
---

## Decided
The "Getting the most out of Monize" tour now visits each feature (Settings > Payee Lookup, the payee and category forms, New Transaction, Rules). Review of that change found four traps, each now handled:
- A step takes one `requires`. Payee Lookup needed "owner" and "not the demo", so a combined requirement `ownerSettings` was added rather than a list of requirements.
- A step's `anchorTimeoutMs` replaces the engine's 10s post-navigation wait. A short timeout plus `fallbackWhenMissing` on a step that navigates loses the race with a slow page load (Settings shows a full-page spinner first). Use the short timeout only for anchors whose absence is a known state, such as a form that cannot open without an account.
- A dialog the reader opens during a tour step sits at z-50, under the tour overlay (z-60), unless the Modal is `elevated`.
- Back from inside an open form used to land on a step on another route; the form's `pushHistory` modal then called `history.back()` on unmount and stranded the engine. The engine now keeps Back on the page while a mounted `skipOnBack` step is current.

## Tried and ruled out
Telling the reader to choose Discard on an unsaved-changes prompt when closing a form: a form's Cancel calls `useFormModal.close`, which skips the dirty check, and the prompt would open under the overlay anyway.

## Watch out
A new `TourRequirement` value has to be added to every full requirement-map literal in the tour tests (`{ ...base, ownerView: true }` style calls too), or type-check fails in CI.

In the code: frontend/src/lib/tours/navigation.ts (backTargetIndex), frontend/src/lib/tours/requirements.ts (ownerSettings), frontend/src/components/tours/TourHost.tsx (POST_NAV_ANCHOR_TIMEOUT, anchorTimeoutMs precedence), frontend/src/components/ui/Modal.tsx (elevated).
