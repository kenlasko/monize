---
title: "INV-CHARGE-005 (issue 2916): a posting in another currency in the category page's per-account breakdown"
author: Node
date: 2026-12-08
branch: claude/issue-2916
cost: { minutes: 28, tokens: 207684 }
touches:
  - backend/src/built-in-reports/account-breakdown-fx.ts
  - backend/src/categories/category-detail.service.spec.ts
  - backend/src/categories/category-detail.service.ts
  - backend/src/categories/dto/category-detail.dto.ts
  - backend/test/integration/investment-category-account-breakdown.integration.spec.ts
  - docs/financial-semantics.md
  - docs/future-plans/investment-charges-tasks.md
  - docs/system-invariants.md
  - "frontend/src/app/categories/[id]/page.test.tsx"
  - frontend/src/components/transactions/widget-shared.ts
---

## Decided
- A part of `readAccountTotalsInReportingCurrency` may be in a currency other than its account's and then names the account's as `accountCurrency`. It is converted into the account's currency at its own day's rate (`convertRateParts` with the account currency as target); the account's `total` is `null` without one. `convertedTotal` converts each part from its own currency; a part already in the reporting currency is added as it is.
- Overloads keep the payee page's `total: number`: only a call with `readMoreParts` can answer `null`.
- Issue 2916 asked for one PR per concern; this branch took INV-CHARGE-005 only and asked the maintainer how to ship 001-004 and 006.

## Tried and ruled out
- Adding the cases to investment-category-postings.integration.spec.ts: it is already over 1000 lines, so a new focused spec file holds them.

## Watch out
- `InvestmentTransactionsService.create` of a cross-currency REINVEST fetches and stores a market rate when none is stored (network reachable in the sandbox). A "no rate" integration case must `DELETE FROM exchange_rates` after the write.
- INV-CHARGE-001's trigger migration must wait until 1.22.0 is tagged (latest tag v1.21.0 on 2026-12-07); merged earlier it ships with phase 2 and refuses 1.21 pods' writes during the rollout.
