---
title: "Issue 2917: INV-REPORT-004 to 006 gaps closed, portfolio precision left as a question"
author: Node
date: 2026-12-08
branch: claude/issue-2917
cost: { minutes: 89, tokens: 684626 }
touches:
  - docs/backend/transactions-and-money.md
  - docs/future-plans/report-rounding-and-aggregation-tasks.md
  - docs/future-plans/split-line-equivalence-tasks.md
  - docs/specs/split-bulk-update.md
  - docs/specs/split-line-equivalence.md
  - docs/system-invariants.md
  - backend/src/net-worth/net-worth.service.spec.ts
  - backend/src/net-worth/net-worth.service.ts
  - frontend/src/components/dashboard/dashboard-hero-figures.test.ts
  - frontend/src/components/dashboard/dashboard-hero-figures.ts
---

## Decided
- INV-REPORT-004: source guards `backend/src/common/category-net.guard.spec.ts` and `frontend/src/lib/category-net.guard.test.ts` fail a per-row Math.abs summed into a figure and SQL `SUM(ABS(`; a legitimate use carries `abs-after-net: <reason>` on its line or the line above. The tag-key breakdown's per-row magnitude is marked (a tag value is not a category), not changed.
- INV-REPORT-006: `is:transfer` matches a split's transfer line at split grain; bulk select-all under the Transfers filter reaches the split, but a recategorization through the Transfers filter (no real category) or a positive `is:transfer` term rewrites no category line (`resolveCategoryRestriction` returns []); client sends `searchFilter` with a bulk update in both modes.
- Amount range reads `COALESCE(splits.amount, transaction.amount)` only when a category/tag/reportSide filter hydrates partial lines (`registerRangeReadsLines`, src/transactions/register-range.util.ts) -- same set that makes computeSplitAwareSum sum lines. Search-only narrowing keeps the parent amount.
- `externalFlowSubtotalsSql` reads splits at line grain (alias `fl`); mocks that routed on "SUM(t.amount)" now route on "SUM(COALESCE(fl.amount, t.amount))".
- Budgets: CategorySpending carries spendingAggregates / transferSpendingAggregates / transferIncomeAggregates; totals fold via resolveCategorySpentAggregate / sumLineActuals / resolveBudgetIncomeAggregate. Line figures keep their reading. Bucket spent left on readings (close freezes them, INV-BUDGET-001).
- Weightings: FxAggregate per bucket, read at reporting places, `unclassifiedPercentage` sent. Net worth months carry `netWorthChangePercent`.
- Portfolio part of INV-REPORT-005 (holding/account figures, 1D bars, Monthly Comparison investment figures, investment page totals) was NOT done: asked the maintainer A/B/C (recommended B: round once at the source and add server sums).

## Tried and ruled out
- Changing CategoryActualRow to carry an FxAggregate: it is serialized in the summary response; kept aggregates in the internal CategoryActuals map instead.
- Reading budget figures at MONEY_SCALE (8) before rounding to 2: still double-rounds the 9.5824999999996 kind of value.

## Watch out
- TypeORM only rewrites `alias.prop` followed by space, `=`, `)` or end; a newline after `brkTag.id` gave "missing FROM-clause entry".
- Hand-built CategorySpending doubles must keep outsideTransferIncome and its aggregate consistent (fixtures must be producible).
- budget-alert spec "resolves each budget owner's own current period" fails unless TZ=UTC.

## Decided (after Ken chose option B)
- Account totals in the portfolio summary are read at the account currency's display places; the server sends `valueWithCash`, `costBasisWithCash` per account and `accountCurrencyTotals` (known* figures + valuationComplete) for accounts sharing one currency. Client reads them through `accountValueWithCash` (frontend/src/lib/portfolio-headline.ts).
- A holding's value/cost/gain already left the server unrounded (exact doubles); rounding them would have made page totals worse, so they stay.
- Intraday (1D) bars: FxAggregate per bar read at display places; closing bar reads the ledger day's `reading` aggregate; breakdown apportions bands like net-worth's groupSecurityBreakdown.
- Kept limits: Monthly Comparison investment figures (period result's four-place series) and investment page totals.

## Watch out
- A per-line amount range under a category filter also has to narrow bulk recategorization (`resolveLineRestriction`), or lines the register hid get rewritten.
- New fields named total*/portfolioValue that can carry a subtotal break the AGENTS "subtotal is not a total" rule; use known* names.
