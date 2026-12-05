---
title: "A fixed bar clipped on the right with no horizontal scrollbar is Chrome pinch zoom, not a layout bug"
author: Ken
date: 2026-12-05
branch: main
cost: { minutes: 3, tokens: 58537 }
id: l-11ed8d23
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/layout/MobileTabBar.tsx
---

## Decided
Issue #2644 (Windows laptop, 125% scaling, Chrome "at 100%"): the mobile tab bar's "More" tab and the page's right edge were cut off, with no horizontal scrollbar, and it would not reproduce. Measuring the reporter's screenshot showed every element at 1.10x of what 125% DPI predicts (FAB h-14 = 77 device px instead of 70; bar h-16 = 88 instead of 80; tab centres all scaled 1.10 from a bar that fits the visible width). Browser zoom reflows the layout, so a fixed inset-x-0 bar would still fit; only touchpad pinch zoom (visual viewport smaller than layout viewport) magnifies without reflowing. No code change.

## Tried and ruled out
- Classic Windows scrollbars + 100vw: the tab bar is `fixed inset-x-0`, sized to the initial containing block, which already excludes the scrollbar, and no ancestor of it has a transform/filter (the swipe transform is on the content div, a sibling).

## Watch out
Ctrl+0 resets browser zoom, not pinch zoom; the reporter pinches out (or opens a new tab). Do not "fix" it with user-scalable=no: desktop Chrome ignores it and it is an accessibility regression.

In the code: frontend/src/components/layout/MobileTabBar.tsx (fixed inset-x-0 grid-cols-5), SwipeShell.tsx (overflow-x-clip wrapper hides overflow, so no horizontal scrollbar shows).
