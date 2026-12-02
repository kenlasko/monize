---
title: "Scheduled split rows are rewritten on every save, so overrides are re-keyed (issue 2660 review)"
author: Node
date: 2026-12-02
branch: claude/issue-2660
cost: { minutes: 11, tokens: 108869 }
touches:
  - backend/test/integration/scheduled-investment-charges.integration.spec.ts
  - docs/system-invariants.md
  - frontend/src/components/scheduled-transactions/ScheduledTransactionForm.test.tsx
  - frontend/src/components/scheduled-transactions/ScheduledTransactionForm.tsx
  - frontend/src/components/scheduled-transactions/OverrideEditorDialog.tsx
  - frontend/src/components/scheduled-transactions/PostTransactionDialog.test.tsx
  - frontend/src/components/scheduled-transactions/PostTransactionDialog.tsx
  - frontend/src/components/scheduled-transactions/ScheduledChargeLinesSummary.test.tsx
  - frontend/src/components/scheduled-transactions/ScheduledChargeLinesSummary.tsx
  - docs/backend/transactions-and-money.md
---

## Decided
- `ScheduledTransactionsService.update` deletes and recreates a split schedule's split rows on every save (new ids), and override JSON split ids are the schedule split ids the override was opened from. `rekeyOverrideSplits` (scheduled-split-investment-charges.ts) renames them in the save's transaction, using each new row's `sourceSplitId`. An override line whose commission was the old template's sum follows the new template's sum; a changed one keeps its figure if the new template can take it; one the new template would refuse keeps its stale id and posts its commission as a new line, rather than becoming unpostable.
- The spec 2.4 departure (override JSON holds a commission, not `investment.charges`) is reported in the PR, not written into the spec: the spec is canonical and the maintainer has not confirmed it.

## Tried and ruled out
- Leaving override ids stale (posting then matched no template): editing even a split schedule's description dropped every saved override's charge kinds and categories.
- Matching stale ids by action and security: a new override line inherited a removed line's charges.

## Watch out
- The frontend is not prettier-formatted; running prettier on a dialog rewrites hundreds of lines. Edit by hand.
- In this test environment CAD and USD both format as "$"; use EUR to tell a currency apart in a component test.
