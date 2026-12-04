---
title: Category icon in the transactions register (Standard vs Folio)
author: Node
date: 2026-12-04
branch: claude/issue-2742
cost: { minutes: 1, tokens: 56905 }
touches:
  - frontend/src/components/transactions/CategoryPill.test.tsx
  - frontend/src/components/transactions/CategoryPill.tsx
---

## Decided
Standard's CategoryPill already draws the icon when the category has one (transactions page passes categoryIconMap). Only Folio's `ledger` form omitted it; it now renders CategoryGlyph (icon tinted in the category colour), keeping the square marker for icon-less categories.

## Tried and ruled out
Running vitest/eslint/tsc: frontend node_modules is not installed in the worktree, so none start; CI is the first check.

## Watch out
The old CategoryPill ledger test asserted no svg; it was inverted. Standard shows no glyph for a category with no icon.
