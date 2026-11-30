---
title: "Pebble inspected row: status label unreadable in dark mode"
author: Node
date: 2026-11-30
branch: claude/issue-2623
cost: { minutes: 5, tokens: 62652 }
touches:
  - frontend/src/components/transactions/StatusCellButton.test.tsx
  - frontend/src/components/transactions/StatusCellButton.tsx
  - frontend/src/components/transactions/variants/PebbleRegister.tsx
---

## Decided
- The Pebble inspected row is an inverted "ink" fill (gray-900 in light, gray-100 in dark). Any control drawn on it needs an `onInk` variant. `StatusCellButton` now takes `onInk` (300-steps in light, 700-steps in dark); PebbleRegister passes `onInk={inspected}`.
- Kept the inverted design and fixed contrast rather than recolouring the highlight.

## Tried and ruled out
- Recolouring the dark-mode highlight (e.g. gray-700): would also touch avatar, amountTone and badge ink colours, so it is a bigger design change.

## Watch out
- A new control placed inside a Pebble row must be checked on the inspected row in both modes.
- A fresh worktree has no node_modules: `npm ci --ignore-scripts` in frontend/ takes about 15s. `tsc --noEmit` needs NODE_OPTIONS=--max-old-space-size=4096.
