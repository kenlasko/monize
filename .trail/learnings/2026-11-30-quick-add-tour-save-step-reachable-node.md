---
title: "Quick Add tour save step: reachable chips, step-level Full Form flag"
author: Node
date: 2026-11-30
branch: claude/issue-2631
cost: { minutes: 18, tokens: 62470 }
touches:
  - e2e/tests/quick-add-tour.spec.ts
  - frontend/src/components/transactions/quick-add/QuickAddDialog.test.tsx
  - frontend/src/lib/tours/definitions/quick-add.test.ts
  - frontend/src/lib/tours/definitions/quick-add.ts
  - frontend/src/lib/tours/types.ts
  - frontend/src/store/tourStore.ts
---

## Decided
- `disableQuickAddFullForm` is a TourStep flag now, not a TourDefinition flag (this supersedes the Nov 30 Quick Add tour learning). `useDisableQuickAddFullForm` reads the current step. It is set on the type, chips and save steps, so Full Form works again on the closing card, which invites another Quick Add.
- The save step has `allowInteraction` and `placement: 'left'`. A fresh user's account chip reads Missing, so Save stays disabled until the chip is used. Without pass-through the dim blocked the chips. With 'top', the card (354px tall at w-80) covered the chips, and 'bottom' flips to 'top' at 1440x900.
- The open, type, chips and save steps carry `requires: 'transactionEntry'`, so a reader with no account sees only the welcome, the + setting and the closing card.

## Tried and ruled out
- 'right' placement: from about 1024px to 1279px wide it clamps over the dialog's Save button. 'left' clamps over only the first two chips there.

## Watch out
- On a phone (below sm) TourTooltip draws an edge sheet that ignores the step's `placement` and picks top or bottom from the auto resolver. A placement choice only matters on desktop.
- `allowInteraction` is what lets clicks through the dim (`passThrough` in TourHost). An interactive advance only makes the cutout itself clickable.
