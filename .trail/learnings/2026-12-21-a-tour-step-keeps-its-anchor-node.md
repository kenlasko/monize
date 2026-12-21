---
title: A tour step keeps its anchor centered while the page around it is still loading
author: Node
date: 2026-12-21
branch: claude/issue-3188
cost: { minutes: 8, tokens: 80444 }
id: l-0ac52339
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/tours/TourHost.tsx
  - frontend/src/lib/scroll-settle.ts
  - frontend/src/hooks/useHighlightTarget.ts
---

## Decided
TourHost scrolled to a step's anchor once. When the step navigates to a page whose anchor exists before the content above it (Settings: the Payee Lookup wrapper is drawn while that section, Connected Apps and Security's trusted devices still load), that content grew the page and pushed the anchor back off screen. It worked on Back and Next only because everything had loaded by then. The scroll now goes through the shared holdScrollWhileSettling (the same one deep-linked rows use), re-centering on every body resize for SCROLL_SETTLE_MS and giving way to the reader's own wheel, touch, key or pointer input.

## Watch out
The effect is keyed on the active step index, not on the `active` object. That object is replaced on every store update, which would restart the hold.

In the code: frontend/src/components/tours/TourHost.tsx (scroll effect), frontend/src/lib/scroll-settle.ts, frontend/src/hooks/useHighlightTarget.ts (SCROLL_SETTLE_MS).
