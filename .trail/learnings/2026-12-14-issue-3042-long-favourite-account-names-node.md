---
title: "Issue #3042: long favourite account names overflowed the dashboard card on phones"
author: Node
date: 2026-12-14
branch: claude/issue-3042
cost: { minutes: 6, tokens: 68785 }
touches:
  - frontend/src/components/dashboard/variants/FavouriteAccountsStandard.tsx
  - frontend/src/components/dashboard/variants/FavouriteAccountsVariants.test.tsx
---

## Decided
- Cause was FavouriteAccountsStandard's tile wrapper: `flex-1` without `min-w-0`, so the name's `truncate` never applied. Added `min-w-0`, made the name column `flex-1`, the balance column `shrink-0`, and truncated the institution line.
- Folio and Pebble already had correct classes; Standard is also what every style renders while reordering.
- Regression test (FavouriteAccountsVariants.test.tsx) walks from the name up to the row and requires `min-w-0` on every child of a `flex` parent; jsdom has no layout, so classes are the only thing checkable.

## Tried and ruled out
- The dashboard grid itself: `grid-cols-1` and DashboardGridItem's one-cell grid are already `minmax(0,1fr)`, not the cause.

## Watch out
- `npm run type-check` OOMs here; `NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit` works.
- The worktree had no node_modules; `npm ci` in frontend/ before vitest.
