---
title: "Recurring Charges panel: scheduled transfers sign by amount (issue 2933)"
author: Node
date: 2026-12-08
branch: claude/issue-2933
cost: { minutes: 5, tokens: 58537 }
touches:
  - frontend/src/components/accounts/shared/RecurringChargesPanel.test.tsx
  - frontend/src/components/accounts/shared/RecurringChargesPanel.tsx
---

## Decided
In `RecurringChargesPanel.tsx` a scheduled transfer is signed and coloured by the sign of `nextOccurrenceEffectiveAmount`, like Bills & Deposits (negative = "-" red, positive = "+" green, zero/null = no sign). The panel only lists schedules with `accountId === this account`, so a transfer there is an outflow. `occurrenceKind` still classifies it as 'transfer'; only the panel's sign/colour helpers changed.

## Tried and ruled out
Keeping transfers unsigned and blue (the old behaviour, `SCHEDULED_KIND_AMOUNT_CLASSES.transfer`): the maintainer called it a bug in the issue thread.

## Watch out
A fresh worktree has no `frontend/node_modules`; vitest and tsc fail until you symlink one from a sibling worktree (and remove the symlink before committing, since `node_modules/` in .gitignore does not match a symlink). Run `tsc --noEmit` with `NODE_OPTIONS=--max-old-space-size=4096` or it aborts on heap.
