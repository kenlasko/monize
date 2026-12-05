---
title: "Issue #2801: PRA country spelled Czech Republic in the frontend"
author: Node
date: 2026-12-05
branch: claude/issue-2801
cost: { minutes: 1, tokens: 37726 }
touches:
  - frontend/src/lib/geographic-allocation.test.ts
  - frontend/src/lib/geographic-allocation.ts
---

## Decided
Changed the PRA entry in frontend/src/lib/geographic-allocation.ts from Czechia to Czech Republic to match the backend exchange table. Added a unit test pinning it.

## Tried and ruled out
Running vitest in the worktree: frontend dependencies were not installed, so npx could not load vite. The cross-layer test over every exchange was not written; it needs a guard design to be agreed first.

## Watch out
Country spellings live in two places (frontend EXCHANGE_TO_REGION and backend exchange-table.ts) with no guard keeping them equal.
