---
title: Brokerage transaction modal width lives in investment-transaction-modal.ts
author: Node
date: 2026-12-01
branch: claude/issue-2665
cost: { minutes: 1, tokens: 31811 }
touches:
  - frontend/src/components/investments/investment-transaction-modal.ts
---

## Decided
The Brokerage (investment) transaction modal width is set only in frontend/src/components/investments/investment-transaction-modal.ts. Widened to 60rem normal, 69rem when a currency conversion is needed (cash modal in transaction-modal.ts is 69rem).

## Tried and ruled out
Running vitest: frontend node_modules is not installed in the worktree, so tests could not run.

## Watch out
Hosts must spread the props helper; form-modal-size.guard.test.ts forbids setting maxWidth/className on the Modal tag directly.
