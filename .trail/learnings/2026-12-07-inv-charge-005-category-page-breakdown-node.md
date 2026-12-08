---
title: "INV-CHARGE-005 (issue 2916): a posting in another currency in the category page's per-account breakdown"
author: Node
date: 2026-12-07
branch: claude/issue-2916
touches:
  - backend/src/built-in-reports/account-breakdown-fx.ts
  - backend/src/categories/category-detail.service.ts
  - backend/test/integration/investment-category-account-breakdown.integration.spec.ts
---

## Decided
- A part of `readAccountTotalsInReportingCurrency` may be in a currency other than its account's: it names the account's as `accountCurrency`. It is converted into the account's currency at its own day's rate (`convertRateParts` with the account currency as the target), and the account's `total` is `null` without one. `convertedTotal` converts each part from its own currency; a part already in the reporting currency is added as it is.
- Overloads keep the payee page's `total: number`: only a call with `readMoreParts` can answer `null`.
- Issue 2916 asked for one PR per concern; this branch took INV-CHARGE-005 only. INV-CHARGE-001's trigger migration waits for 1.22.0 to be tagged (latest tag v1.21.0 on 2026-12-07).

## Watch out
- `InvestmentTransactionsService.create` of a cross-currency REINVEST fetches and stores a market rate when none is stored (the network was reachable here). A "no rate" integration case must `DELETE FROM exchange_rates` after the write, or it reads the fetched rate.
