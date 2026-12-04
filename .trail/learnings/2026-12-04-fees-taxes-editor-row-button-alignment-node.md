---
title: "Fees/taxes editor row: button alignment, delete tooltip, memo width"
author: Node
date: 2026-12-04
branch: claude/issue-2747
cost: { minutes: 1, tokens: 68242 }
touches:
  - frontend/src/components/investments/InvestmentChargesEditor.test.tsx
  - frontend/src/components/investments/InvestmentChargesEditor.tsx
  - frontend/src/components/transactions/SplitLineButtons.tsx
  - frontend/src/i18n/messages/de/investments.json
  - frontend/src/i18n/messages/en/investments.json
  - frontend/src/i18n/messages/es/investments.json
  - frontend/src/i18n/messages/fr/investments.json
  - frontend/src/i18n/messages/hi/investments.json
  - frontend/src/i18n/messages/id/investments.json
  - frontend/src/i18n/messages/it/investments.json
---

## Decided
- The fees/taxes editor is frontend/src/components/investments/InvestmentChargesEditor.tsx. In the table layout the row buttons sit in a cell as tall as the inputs (h-[2.375rem] items-center), not the row, because a remainder hint under the amount stretches the row.
- The delete tooltip is charges.removeLine ("Delete fee/tax"). The accessible name stays numbered in charges.removeLineNumbered, passed through the new optional ariaLabel prop on RemoveSplitLineButton, so tests and e2e lookups by "Remove fee or tax N" keep working.
- Memo column widened by trimming category and amount (15/30/19/28/8).

## Tried and ruled out
- Could not run vitest, lint or type-check: frontend/ had no node_modules in the worktree. CI is the check.

## Watch out
- Renaming an i18n key means updating every locale's investments.json and rerunning npm run i18n:pseudo.
- RemoveSplitLineButton is shared with SplitEditor and the rule editor, so keep its prop additions optional.
