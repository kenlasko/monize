---
title: "Reconcile page tests leave the statements read pending by default, because most tests pick an account without waiting"
author: Ken
date: 2026-12-19
branch: feat/reconcile-previous-statement-balance
cost: { minutes: 14, tokens: 91227 }
id: l-b69a298b
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/deliveries/delivery-timeline.ts
  - frontend/src/components/deliveries/delivery-summary.ts
  - frontend/src/components/reconcile/previous-statement.ts
  - frontend/src/components/reconcile/usePreviousStatement.ts
  - frontend/src/components/reconcile/PreviousStatementBalance.tsx
  - frontend/src/components/reconcile/previous-statement.test.ts
  - frontend/src/components/reconcile/usePreviousStatement.test.ts
  - frontend/src/app/reconcile/page.test.tsx
---

## Decided
The reconcile page reads the account's statements as soon as an account is chosen, to show the previous statement's ending balance. The page suite's default mock for that read is a promise that never settles. Only the tests about the previous statement answer it.

## Tried and ruled out
Resolving it to an empty list by default made nine existing tests fail on React's act() warning. Those tests change the Account select and assert straight away. The read's answer lands after the test has finished, which counts as an update outside act().

## Watch out
A new page-level read that starts when an account is chosen hits the same thing. Leave its default pending, or make those tests await.

In the code:
- frontend/src/app/reconcile/page.test.tsx: `mockListStatements.mockReturnValue(new Promise(() => {}))` in beforeEach
- frontend/src/components/reconcile/usePreviousStatement.ts
