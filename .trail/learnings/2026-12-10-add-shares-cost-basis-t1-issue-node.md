---
title: "Add Shares cost basis T1 (issue 2964): one row-level predicate, a scoped once-only refresh, and the guards it ran into"
author: Node
date: 2026-12-10
branch: claude/issue-2964
cost: { minutes: 39, tokens: 368825 }
touches:
  - backend/src/securities/investment-transactions.service.spec.ts
  - backend/src/securities/investment-transactions.service.ts
  - docs/release-notes/1.23.0.md
  - backend/eslint.config.mjs
  - backend/src/common/jobs/fetch-sync.service.ts
  - backend/src/mcp/tools/investments.tool.ts
  - backend/src/securities/add-shares-basis-refresh.service.spec.ts
  - backend/src/securities/add-shares-basis-refresh.service.ts
  - backend/src/securities/rls-context-smoke.spec.ts
  - backend/src/securities/securities.module.ts
---

## Decided
- `isUnknownCostShareMovement(row)` (REMOVE_SHARES, or ADD_SHARES without a positive price) replaced `isQuantityOnlyAction(action)`; `isPricedShareAddition` and `storedShareAdditionPrice` sit beside it. `investment-replay.guard.spec.ts` fails an ADD_SHARES case branch in the four basis folds that does not ask the predicate, and any return of `isQuantityOnlyAction`.
- The post-upgrade refresh (`AddSharesBasisRefreshService`) rebuilds only the (account, security) scopes holding a priced ADD_SHARES, through `rebuildScopesFromTransactions`, not whole accounts: `rebuildAccountsFromTransactions` deletes and recreates every holding of the account, including transactionless imported ones. Run-once marker and lease: `fetch_sync` row `add-shares-basis-refresh`, the rate-history upgrade sweep's pattern. No cron.
- An edit that turns another action into ADD_SHARES and states no price stores it unpriced (update and edit preview), so a BUY's price never becomes a basis by accident. T2's form must send the price explicitly (and a way to clear it) on an Add Shares edit.

## Tried and ruled out
- Describing the optional price in the MCP `manage_investment_transactions` schema: `src/mcp/tools-list-budget.spec.ts` caps that tool at 4917 bytes and the total at 69905; about 110 extra bytes broke both. Only the assistant's `tool-definitions.ts` text was changed.

## Watch out
- A new raw `FROM investment_transactions` needs `includes VOID` or a NON_VOID marker within 20 lines (`investment-void-classification.guard.spec.ts`).
- `npm run test:changed` sets no worker cap and lists about 540 specs for a change in the replay files; on a 10 GiB machine run the same list with `--maxWorkers=2`.
- Pre-existing, not fixed: QIF investment rows store exchangeRate 1 across two currencies, and the lots replay (no `rateFor`) takes that as par for every acquisition, now including a priced ADD_SHARES.
