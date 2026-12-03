---
title: "Pebble investment register shares @ price"
author: Node
date: 2026-12-03
branch: claude/issue-2718
cost: { minutes: 1, tokens: 52186 }
touches:
  - frontend/src/components/investments/InvestmentTransactionList.uiStyles.test.tsx
  - frontend/src/components/investments/variants/InvestmentPebbleRegister.tsx
---

## Decided
Pebble brokerage row (frontend/src/components/investments/variants/InvestmentPebbleRegister.tsx) renders shares and price in one nowrap span, each in its own child span, with an "@" between when both columns are visible.

## Tried and ruled out
Running tests: frontend/node_modules was absent in the worktree, so nothing could run.

## Watch out
Keep shares and price in separate child spans: uiStyles tests use getByText('10'), which fails if the text nodes share one element.
