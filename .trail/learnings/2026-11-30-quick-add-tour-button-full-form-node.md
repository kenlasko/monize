---
title: "Quick Add tour: + button, Full Form and dialog steps"
author: Node
date: 2026-11-30
branch: claude/issue-2631
cost: { minutes: 42, tokens: 301329 }
touches:
  - frontend/src/app/transactions/page.tsx
  - frontend/src/components/transactions/quick-add/QuickAddDialog.test.tsx
  - frontend/src/components/transactions/quick-add/QuickAddDialog.tsx
  - frontend/src/i18n/messages/de/tours.json
  - frontend/src/i18n/messages/en-GB/tours.json
  - frontend/src/i18n/messages/en/tours.json
  - frontend/src/i18n/messages/es/tours.json
  - frontend/src/i18n/messages/fr/tours.json
  - frontend/src/i18n/messages/hi/tours.json
  - frontend/src/i18n/messages/id/tours.json
---

## Decided
- `quick-add/basics` (frontend/src/lib/tours/definitions/quick-add.ts) is evergreen with version '1.22', gated on `ownerView`. Steps: welcome, open (header button or tab bar +), type (advances when the "Read As" chips appear), chips (allowInteraction), save (disappear on the input), plusButton (/settings, the "The + button opens" select), done.
- Any running tour makes the Transactions + open New Transaction (the intro walks that form). A tour that sets `TourDefinition.plusOpensQuickAdd` gets Quick Add instead, whatever `mobileAddOpens` says. The + carries the anchor of the header button it stands in for: `quickAddButton` or `transactionsNewButton`.
- `TourDefinition.disableQuickAddFullForm` greys out Full Form during the tour. Full Form closes Quick Add and opens New Transaction, so the save step's disappear advance fired, the tour pushed /settings and the handed-off entry was lost.

## Tried and ruled out
- Anchoring Quick Add's buttons through FormActions `anchorProps`: it adds a wrapper div, and Pebble's CSS targets `.ui-qa-actions > *`. The anchor sits on the existing `ui-qa-foot` div instead, which covers the balance card and the buttons.

## Watch out
- A fresh user with one account gets "Account: missing" in Quick Add (no history to guess from), so Save is disabled. The E2E spec picks the account on its chip during the chips step.
- The e2e stack's backend build runs out of heap at the default 2 GB in a rootless container. A local compose override setting NODE_OPTIONS=--max-old-space-size=3072 on `backend` fixes it. Run Playwright with plain `docker run` (no `--user`), because rootless uid mapping blocks writes to test-results.
- After `--build`, the first E2E run against the `next dev` frontend can time out while routes compile. Re-run before you read it as a failure.
