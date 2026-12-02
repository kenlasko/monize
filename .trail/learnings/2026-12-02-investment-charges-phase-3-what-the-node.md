---
title: "Investment charges phase 3: what the pre-PR review changed"
author: Node
date: 2026-12-02
branch: claude/issue-2657
cost: { minutes: 30, tokens: 217231 }
touches:
  - docs/future-plans/investment-charges-tasks.md
  - docs/system-invariants.md
  - backend/src/budgets/budget-reports.service.spec.ts
  - backend/src/budgets/budget-reports.service.ts
  - backend/src/budgets/budgets.service.spec.ts
  - backend/src/budgets/budget-spending.util.spec.ts
  - backend/src/budgets/budget-spending.util.ts
  - backend/src/budgets/budgets.service.ts
  - backend/test/integration/investment-category-postings.integration.spec.ts
  - backend/src/transactions/transaction-analytics.service.spec.ts
---

## Decided
- A cross-currency investment row with no positive exchange_rate posts its amount in the security's currency with no own rate, so each consumer's own converter handles it on the row's date (market rate, or the figure withheld with the pair named); a same-currency row needs no rate at all. A NULL amount was dropped or summed as zero by every consumer. Spec section 12 was updated to this mechanism.
- The category page reads its summary and monthly totals with `investmentPostings=true` (`withInvestmentPostings` in TransactionAnalyticsService): linked cash rows out, postings in. The register filtered by a category leaves it off (spec 9.4: the register is no consumer).
- `tradingCharges` (positive, part of the figure) is on Spending by Category, the Monthly Category Breakdown, Income vs Expenses, Cash Flow, the category page's summary (`converted.tradingCharges`) and each budget line; get_budget_status lists `tradingChargeCategories`. Shared SQL column: `TRADING_CHARGES_SQL` / `NO_TRADING_CHARGES_SQL`.
- The postings guard works per function or method (`codeUnits`), with a reviewed `file#unit` list of category reads that are no category figure.

## Watch out
- `convertRatePartAggregates` reads a missing sum as 0 (`Number(row[name]) || 0`), so a part without a key is safe to pass.
- A unit spec whose manager mock answers every query with one fixture hands it to the postings read too; route by `includes("investment_transaction_charges")`.
