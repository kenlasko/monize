---
title: "Issue 2925: INV-REPORT-006 closed, INV-REPORT-005 Monthly Comparison and bucket spent"
author: Node
date: 2026-12-08
branch: claude/issue-2925
cost: { minutes: 29, tokens: 290240 }
touches:
  - backend/src/transactions/register-range.util.ts
  - backend/src/transactions/transaction-bulk-update.service.ts
  - backend/src/transactions/transaction-search-query.util.ts
  - backend/src/transactions/transactions.service.ts
  - website/docs/categories-and-payees.html
  - website/docs/reports.html
  - website/docs/search-index.json
  - website/docs/transactions.html
  - docs/future-plans/report-rounding-and-aggregation-tasks.md
  - docs/future-plans/split-line-equivalence-tasks.md
---

## Decided
- Recategorization line restriction (resolveLineRestriction, transaction-bulk-update.service.ts) now narrows by: the uncategorized pseudo-id (category_id IS NULL lines plus real ids), a tag filter (parent tag -> all lines, else tagged lines), a search (linesMatchingSearch runs applyTransactionSearch at split grain on the parents), and the range on the line. Select-all under uncategorized alone still takes whole rows only (INV-REGISTER-002).
- registerRangeReadsLines counts ANY narrowing search (registerSearchNarrows, which lives in transaction-search-query.util because the search-door guard allows the parser only there). computeSplitAwareSum reads lines whenever registerRangeReadsLines does and applies the search to saSplits; createFilteredAnalyticsQuery compares the range on the line under category/tag/search too.
- Tag-key breakdown joins Tag with "id IN parent tags OR id IN line tags" and dedupes by value with NOT EXISTS over the same union.
- Monthly breakdown whole-row transfer branch: INVESTMENT_EXCLUSION_NO_SPLITS (Sankey scope).
- Monthly Comparison: getPeriodResult({reportPlaces}) loads netWorth.getDailyInvestmentReadings and investedFiguresAtPlaces folds IV(e) - IV(b) - capitalIn + capitalOut + income from readings and foldInvestedFlows' exactByDay.
- Bucket spent: computeBudgetBucketFigures spentOf folds line spentAggregate; live via BudgetsService.getSummaryWithLineAggregates (getSummary strips lineAggregates), close via PeriodActuals.lineAggregates. Old frozen rows untouched.

## Tried and ruled out
- Spelling NOT EXISTS investment_transactions inline: investment-filter.guard.spec fails it; use investmentLinkedSplitExclusion.
- Importing parseTransactionSearch outside transaction-search-query.util: transaction-search.guard.spec fails it.

## Watch out
- TypeORM alias rewrite: "brkTag.id\n" breaks; wrap as (x < brkTag.id).
- tags have a case-insensitive unique name per user; "TRIP:rome" collides with "trip:rome" in fixtures.
- Local integration runs: postgres:18-alpine container, DATABASE_PORT etc env, npx jest --config ./test/jest-integration.json --runInBand <file>.
- Open after this: INV-REPORT-005 investment page totals (frontend pageSum over server rows) and the FX caveat (exact product / quotient needs the decimal amount and rate at every FxAggregate.add call site).
