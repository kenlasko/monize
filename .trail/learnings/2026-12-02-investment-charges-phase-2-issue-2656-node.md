---
title: "Investment charges phase 2 (issue 2656): what the second and third review passes found"
author: Node
date: 2026-12-02
branch: claude/issue-2656
cost: { minutes: 59, tokens: 495924 }
touches:
  - backend/src/mcp/tools/investments.tool.ts
  - frontend/src/lib/investment-actions.ts
  - backend/src/bonds/embedded-series-carry.spec.ts
  - backend/src/bonds/embedded-series-carry.ts
  - backend/src/securities/investment-transactions.service.spec.ts
  - backend/src/securities/investment-transactions.service.ts
  - backend/src/transactions/transaction-split.service.spec.ts
  - backend/test/integration/investment-charges.integration.spec.ts
  - database/migrations/20261201213205_investment_charges.sql
  - docs/backend/transactions-and-money.md
---

## Decided
- An EDIT's total and price come from one function, `resolveEditedInvestmentAmounts` (backend/src/securities/investment-amount.util.ts), called by `update()` and by the edit preview the assistant and MCP confirm from. The preview used to re-derive the total from the stored price; with a distribution's total now net of its commission that refused an imported dividend that stores no price.
- A commission a request states is compared with the stored one at four places (what a DTO can state), while sums and the database check stay at the columns' eight. The preview returns the commission at four places because the adapters sign it and send it back through `@IsMoneyAmount(4)`.
- A negative `commission` (a QIF or KMyMoney rebate) is outside INV-CHARGE-001: no line can state it, so the row owns none and the commit trigger allows exactly that shape. `writeLegacyCommissionLines` and the backfill skip it on purpose.
- `backfill_investment_charge_lines` also clears `investment_commission` on scheduled split lines (and override JSON lines) that are cash distributions: `computeInvestmentCashImpact` now takes a distribution's commission off, and posting never applied it.
- `createEmbeddedForSplit` resolves a split line's one commission against the lines of the row it replaces, carried by `readEmbeddedSeriesCarry` with the bond series. A parent edit recreates its embedded rows, so resolving against nothing dropped a migrated line's review marker.

## Tried and ruled out
- Loading the gross into the form for Duplicate and the history quick-fill: a new entry inherits no charge lines, so the copy deposited more than its source. A copy takes the net (`source.totalAmount`).
- Longer MCP parameter descriptions for the distribution rule: `src/mcp/tools-list-budget.spec.ts` holds the whole tools/list payload to a byte budget with about 55 bytes spare. The long explanation lives in the assistant's tool definition; the MCP wording is one short clause.
- Tolerating a commission with no line in the trigger so a previous-release pod can write during a rollout: it would still refuse that pod's edit of a migrated row's commission and would stop catching a writer that forgets its lines. The strict check stays, as the plan places it; the migration header and the pull request say what a rollout sees.

## Watch out
- After some integration suites (`migration-path`, `rls-enforcement`) the shared `monize_test` database is left on a baseline schema without the charge triggers. A benchmark or a manual query against it can silently measure nothing; build a scratch database from `database/schema.sql` instead.
- An embedded distribution row written before the net rule stores a price that no longer reproduces its total. The split editor loads it through `embeddedLineEntryPrice` (frontend/src/lib/investment-actions.ts); loading the stored price makes the parent's next save fail with `embeddedSplitAmountMismatch`.
- `trail check` flags the registries that name `investment_transaction_charges` against the learning that ruled out a `@OneToMany charges` relation. Those are keyword matches: no such relation exists on the entity.
- Still open for later phases, reported in the pull request: the assistant and MCP cannot change the action of a row that holds an income category (their tools gain `incomeCategoryId` in phase 8); the form multiplies a distribution that stores a quantity and a per-share price when it is edited (pre-existing); an action change on an imported distribution with no price re-derives its total as zero (pre-existing).
