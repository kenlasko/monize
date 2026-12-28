---
title: "Money Plus act 8, 25 and 28 are now imported, and act 6 and 7 stay reported even though a sample file has them"
author: Node
date: 2026-12-27
branch: claude/issue-3348
cost: { minutes: 4, tokens: 143834 }
id: l-cb5ce837
scope: repo
status: active
replaces: l-b72f148c
src: agent
touches:
  - backend/src/import/mny/model/mny-actions.ts
  - docs/ms-money-data-model.md
  - backend/test/integration/mny-import.integration.spec.ts
---

## Decided
- Issue #3323 and #3297 named act 6 Other Income and act 7 Other Expense; both import and are listed for checking. The name of 6 comes from the money-redux project, which entered every activity once under its own name.
- Act 8 Return of Capital, 25 Mid-Term Cap Gains Dist and 28 its reinvestment import without a note, because Money's own register names them in the regression sample (PR #3347).
- Issue #3348 was reported against 1.24.3 and was already fixed by PR #3347. The extra cash debit it describes was not a second bug: with the security row skipped, the bank credit imported as a plain transfer out of the investment cash. Mapping the code removed both. What was missing was a test on the written rows and the cost basis, which now exists.

## Tried and ruled out
- Looking for a separate cash fix for the return paid into a bank: importing the sample into a real database writes one bank credit and no debit.

## Watch out
- The regression sample also carries act 6 and 7 (and 10, 24, 26), so the doc sentence saying no file here carries 6 or 7 is out of date, and those codes could leave the unconfirmed set. That is reported on #3348, not decided.
- Work a cost basis out from Money's quantities and US prices: the totals in Money's investment report are in BRL whatever the row's currency.
- The sign of the amount is discarded, as for every action, so a refund recorded as a negative Other Expense would import as an expense. No such row is known.

In the code: backend/src/import/mny/model/mny-actions.ts, docs/ms-money-data-model.md, backend/test/integration/mny-import.integration.spec.ts.
