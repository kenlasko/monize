---
title: "Closing the listed shared-access leaks did not make the investment rule enforced: search every row that carries another account"
author: Ken
date: 2026-12-28
branch: fix/delegation-investment-leaks
cost: { minutes: 1, tokens: 5278 }
id: l-a3993527
scope: repo
status: active
replaces: l-fa147dbe
src: agent
touches:
  - backend/src/securities/investment-scope.util.ts
  - backend/src/delegation/transfer-mask.util.ts
  - docs/system-invariants.md
---

## Decided
Ken (2026-12-28) asked for the two shared-access leaks listed in PR #3333 to be closed. The rule about unshared investment halves stays marked partial, because a code review of that fix found older reads that leak the same way.
- The summary above the investment transaction report covers only the accounts a delegate can read. The service takes that scope as a required argument, so a new caller cannot forget it.
- A trade paid from an account the delegate cannot read carries only its id and "Hidden account", as the other side of a transfer does.

## Tried and ruled out
- Marking the rule enforced once the two listed leaks were closed. The search for others had covered only the report controllers. The transfer masks act on a row that is itself a transfer, so an account or trade carried by a split line or a scheduled trade passes them untouched.
- Removing the settlement currency from the row as well. It is the unit of the trade's own exchange rate, so hiding it would leave a rate with no currency.
- Hiding the account in the single-row read too. No delegate can reach that route, and the edit path saves the row it loads, so a stub could be written back.

## Watch out
- Letting delegates onto a route checks no account by itself. A route with an account id in its path needs the decorator that names it, because the guard skips the check without one.
- A section can guard routes in another controller: the loan projection sits behind Reports but lives with scheduled transactions.

In the code: hideUnreadableFundingAccounts in backend/src/securities/investment-scope.util.ts, maskTransactionRow in backend/src/delegation/transfer-mask.util.ts, maskLeg in delegate-scheduled-transfer-mask.interceptor.ts, DelegatedAccountParam, INV-DELEGATION-002 and its unenforced paths in docs/system-invariants.md.
