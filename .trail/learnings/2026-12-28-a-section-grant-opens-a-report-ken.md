---
title: "A section grant opens a report to a delegate but never an account, and an account a trade was paid from shows as Hidden account"
author: Ken
date: 2026-12-28
branch: fix/delegation-investment-leaks
cost: { minutes: 13, tokens: 193942 }
id: l-fa147dbe
scope: repo
status: active
src: agent
touches:
  - docs/release-notes/1.24.4.md
  - docs/release-notes/README.md
  - backend/src/securities/investment-scope.util.ts
  - backend/src/investment-reports/investment-transaction-summary.service.ts
---

## Decided
Ken (2026-12-28) asked for the two shared-access leaks that PR #3333 had listed as not fixed to be closed.
- The summary above the investment transaction report counted every investment account of the owner for a delegate with the Reports section. It now covers only the accounts they can read, resolved by the controller as the category and payee pages do, and passed to the service as a required argument so a new caller cannot forget it.
- A trade in the brokerage list carried the whole account it was paid from, with name and balance. A delegate who cannot read that account now gets its id and "Hidden account", the same as the other side of a transfer.

## Tried and ruled out
- Removing the settlement currency from the row as well. It is the unit of the trade's own exchange rate, and the trade belongs to an account the delegate can read, so hiding it would leave a rate with no currency.
- Hiding the account inside the single-row read too. No delegate can reach that route, and the edit path saves the row it loads, so a stub there could be written back.

## Watch out
- Built-in reports and running a saved report refuse a delegate entirely, so this summary was the only report route that returned figures. A report opened to delegates later has to narrow the accounts itself.
- The hiding must run after the currencies and reporting rates are attached, because they are read from the loaded account.

In the code: hideUnreadableFundingAccounts in backend/src/securities/investment-scope.util.ts, resolveAccountIds in backend/src/investment-reports/investment-transaction-summary.service.ts, INV-DELEGATION-002 (now enforced), delegate-linked-half.integration.spec.ts. linked-pair-widening.guard.spec.ts now scans investment-reports too.
