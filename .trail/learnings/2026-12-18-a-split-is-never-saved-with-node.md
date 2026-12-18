---
title: "A split is never saved with part of its amount unassigned, not even as an uncategorized line"
author: Node
date: 2026-12-18
branch: claude/issue-3119
cost: { minutes: 20, tokens: 209394 }
id: l-7bcd210f
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/transactions/SplitEditor.tsx
  - frontend/src/components/transactions/TransactionForm.test.tsx
  - frontend/src/components/transactions/TransactionForm.tsx
  - frontend/src/components/transactions/UnbalancedSplitDialog.test.tsx
  - frontend/src/components/transactions/UnbalancedSplitDialog.tsx
  - frontend/src/components/transactions/split-remainder.test.ts
  - frontend/src/components/transactions/split-remainder.ts
  - frontend/src/i18n/messages/de/transactions.json
  - frontend/src/i18n/messages/en/transactions.json
  - frontend/src/i18n/messages/es/transactions.json
---

## Decided
Issue #3119 (unbalanced split on save): Ken ruled out any option that saves a split with part of the total unassigned ("could break things downstream"). The save-time dialog offers only: go back (default), set the total to the lines' sum, or spread the difference proportionally. A disabled option always states its reason.

## Tried and ruled out
"Leave the remainder uncategorized" (append a line with no category for the difference, as Microsoft Money offers): technically balances the split, but is exactly what the maintainer vetoed.

## Watch out
Spreading is withheld while a line is an investment or a cross-currency transfer (their amounts are tied to the trade or the received amount). Changing the total is withheld for a foreign-currency entry (the amount is derived from foreign amount x rate) and when the lines sum to zero.

In the code: frontend/src/components/transactions/UnbalancedSplitDialog.tsx, split-remainder.ts (shared with SplitEditor's Distribute Proportionally), TransactionForm.tsx submitThen / handleUnbalancedSplitResolve. ScheduledTransactionForm still refuses an unbalanced split with a toast.
