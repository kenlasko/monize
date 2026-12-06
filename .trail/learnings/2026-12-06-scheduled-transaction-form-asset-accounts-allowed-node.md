---
title: "Scheduled transaction form: Asset accounts allowed in account pickers (#2820)"
author: Node
date: 2026-12-06
branch: claude/issue-2820
cost: { minutes: 2, tokens: 59430 }
touches:
  - frontend/src/components/scheduled-transactions/ScheduledTransactionForm.test.tsx
  - frontend/src/components/scheduled-transactions/ScheduledTransactionForm.tsx
---

## Decided
- ScheduledTransactionForm.tsx `accountOptions` and `transferToAccountOptions` no longer exclude accountType ASSET (closed and INVESTMENT_BROKERAGE still excluded). The backend never restricted account type, so the fix was frontend only.
- `fundingAccountOptions` (investment mode) keeps its ASSET exclusion, since it mirrors InvestmentTransactionForm.

## Tried and ruled out
- Always adding the record's own (possibly closed) account back to the list: not done, the maintainer asked only to allow Asset accounts.

## Watch out
- A fresh worktree has no node_modules; `npm ci --ignore-scripts` in frontend/ takes about 20s and is needed before vitest will run.
- The existing form test asserted Asset accounts are absent; update it when changing these filters.
