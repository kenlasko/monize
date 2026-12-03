---
title: "Investments list: Fee/Tax pill removed in Normal view (#2738)"
author: Node
date: 2026-12-03
branch: claude/issue-2738
cost: { minutes: 1, tokens: 50434 }
touches:
  - frontend/src/components/investments/InvestmentChargePills.tsx
  - frontend/src/components/investments/InvestmentTransactionList.test.tsx
  - frontend/src/components/investments/InvestmentTransactionList.tsx
---

## Decided
Added `hideCharges` prop to `InvestmentChargePills`; only the table's Normal-density row passes it. Gross, income category and review pills stay.

## Tried and ruled out
Removing Fee/Tax pills from the component outright: phone card and Pebble register have no Fees/Taxes column and would lose the information.

## Watch out
The worktree has no node_modules, so vitest could not run; the updated assertion in InvestmentTransactionList.test.tsx is unverified locally.
