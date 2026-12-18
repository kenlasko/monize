---
title: "An unbalanced split asks what to do on every surface that saves one, and never saves part of the amount unassigned"
author: Node
date: 2026-12-18
branch: claude/issue-3119
cost: { minutes: 1, tokens: 1872 }
id: l-d7875450
scope: repo
status: active
replaces: l-7bcd210f
src: agent
touches:
  - frontend/src/components/transactions/UnbalancedSplitDialog.tsx
---

## Decided
Issue #3119: saving lines that do not add up to the amount opens one shared dialog (go back by default, change the amount to the lines' sum, or spread the difference proportionally) instead of an error toast. Ken wants split save behaviour consistent across surfaces: the transaction form, the schedule form's save and the Post Transaction dialog all use the same dialog. A change to how splits behave on save belongs on every surface that saves a split.
Ken ruled out any option that saves part of the amount unassigned ("could break things downstream"), including a line with no category for the difference.

## Tried and ruled out
"Leave the remainder uncategorized" (Microsoft Money's fourth option): vetoed by the maintainer.
Changing only the transaction form: the schedule surfaces would then disagree with it, which the maintainer rejected.

## Watch out
A disabled option always states its reason. Spreading is withheld while a line is an investment or a cross-currency transfer. Changing the amount is withheld for a foreign-currency entry (transaction form, a foreign bill in Post Transaction) and when the lines sum to zero; the schedule form's split mode is never foreign nor estimated.
The occurrence override editor has no sum check of this kind.

In the code: frontend/src/components/transactions/UnbalancedSplitDialog.tsx, split-remainder.ts (distributeRemainderProportionally on allocateByWeight, splitLinePlaces), TransactionForm.tsx submitThen, ScheduledTransactionForm.tsx submitSchedule, PostTransactionDialog.tsx handlePost(override).
