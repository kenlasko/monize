---
title: "A delegate gets a pair's other half only when they can open it, decided from the request context"
author: Node
date: 2026-12-27
branch: claude/issue-3332
cost: { minutes: 15, tokens: 329796 }
id: l-77b3234b
scope: repo
status: active
src: agent
touches:
  - backend/src/auth/strategies/jwt.strategy.spec.ts
  - backend/src/auth/strategies/jwt.strategy.ts
  - backend/src/common/interceptors/request-context.interceptor.spec.ts
  - backend/src/common/interceptors/request-context.interceptor.ts
  - backend/src/common/request-context.ts
  - backend/src/net-worth/daily-investments-in-flight.spec.ts
  - backend/src/net-worth/daily-investments-in-flight.ts
  - backend/src/securities/investment-scope.util.spec.ts
  - backend/src/securities/investment-scope.util.ts
  - backend/src/securities/investment-transactions.service.spec.ts
---

## Decided
An acting delegate (shared access) must not be given the linked half of a brokerage and cash pair they were not granted (issue #3332, following Ken's answer to D5 in discussion #3280). The accounts the delegation can read travel in the request context instead of being passed as a parameter, so no read path can forget them.

## Tried and ruled out
Passing the readable accounts as an argument, as the issue suggested: about thirty method signatures in eight services, and any one missed silently widens again.

## Watch out
The portfolio memo, intraday cache and in-flight daily valuation were keyed on the requested ids only, so a changed grant could be answered from the wider entry; any new cache of an investment answer needs the readable set in its key. The investment transaction summary report still ignores account grants entirely for a delegate with the Reports section. That is separate and was left alone.

In the code: missingLinkedHalves and resolveInvestmentScopeAccountIds in backend/src/securities/investment-scope.util.ts, readableAccountsKey in backend/src/common/request-context.ts, INV-DELEGATION-002. The full backend typecheck needs more than a 4 GB heap; a temporary tsconfig listing only the touched files checks them in seconds.
