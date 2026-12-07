---
title: "Pebble investment row hides shares @ price for distributions"
author: Node
date: 2026-12-07
branch: claude/issue-2902
cost: { minutes: 5, tokens: 66451 }
touches:
  - docs/frontend/tables-and-registers.md
  - frontend/src/components/investments/InvestmentTransactionList.uiStyles.test.tsx
  - frontend/src/components/investments/variants/InvestmentPebbleRegister.tsx
---

## Decided
Pebble brokerage row hides "<shares> @ <price>" for cash distributions via isCashDistribution (lib/investment-actions.ts), since their price field is the amount paid; SPLIT shows its ratio alone. The standard table and phone card still show the Shares/Price columns.

## Tried and ruled out
None.

## Watch out
frontend/node_modules is absent in a fresh worktree; `npm ci --ignore-scripts` takes ~20s. `npm run type-check` hits the heap limit; use NODE_OPTIONS=--max-old-space-size=4096 npx tsc --noEmit.
