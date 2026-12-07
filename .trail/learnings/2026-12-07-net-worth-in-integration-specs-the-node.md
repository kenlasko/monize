---
title: "Net worth in integration specs: the debounced recalc is stubbed"
author: Node
date: 2026-12-07
branch: claude/issue-2901
cost: { minutes: 14, tokens: 149182 }
touches:
  - backend/test/integration/asset-appraisal-balance-fx.integration.spec.ts
  - backend/test/integration/report-signed-expense-categories.integration.spec.ts
  - docs/future-plans/physical-asset-revaluation-tasks.md
  - docs/future-plans/physical-asset-revaluation.md
---

## Decided
To assert a net-worth move after a write in an integration spec, assert `netWorth.triggerDebouncedRecalc` was called with the account, then run `netWorth.recalculateAccount(userId, accountId)` yourself inside `withUserContext`, then read `AccountsService.getSummary` (asset-appraisal-balance-fx.integration.spec.ts).

## Tried and ruled out
`settlePendingAccountRecalcs()` after the write: it settles nothing, because `createIntegrationModule` (test/helpers/integration-setup.ts) replaces `triggerDebouncedRecalc` with a no-op jest spy, so no timer is ever registered. Waiting out the 2 s debounce does nothing either.

## Watch out
`getSummary().netWorth` reads the latest `monthly_account_balances` snapshot, not `accounts.current_balance`; `totalBalance` moves immediately while `netWorth` stays stale until the recompute runs. The first `getSummary` populates snapshots via `ensurePopulated`, which hides the stub until the second read.
