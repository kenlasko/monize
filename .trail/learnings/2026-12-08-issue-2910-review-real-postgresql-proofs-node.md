---
title: "Issue #2910 review: real-PostgreSQL proofs of the budget add-line locks and roll-up"
author: Node
date: 2026-12-08
branch: claude/issue-2910
cost: { minutes: 10, tokens: 85307 }
touches:
  - backend/test/integration/budget-subcategory-rollup.integration.spec.ts
  - docs/specs/budget-subcategory-rollup.md
  - docs/system-invariants.md
  - backend/test/integration/budget-add-line-race.integration.spec.ts
---

## Decided
- Race spec backend/test/integration/budget-add-line-race.integration.spec.ts forces "close first, add second": hold the OPEN period row FOR UPDATE on a third connection (holdLock), start closePeriod, waitForLockWaiters(1), start the add, waitForLockWaiters(2), release. Tuple-lock waiters are granted in arrival order, so the close wins.
- Two-adds race uses raceTwo with a gate of `SELECT ... FROM budgets ... FOR UPDATE`.
- Roll-up spec backend/test/integration/budget-subcategory-rollup.integration.spec.ts uses createIntegrationModule([SecuritiesModule, CategoriesModule]) and calls queryCategorySpending directly (pattern from investment-category-postings spec) to get split + posting + transfer coverage in one file.
- Mutation-checked: budget lock FOR UPDATE -> 2 close cases fail (deadlock); single OPEN-period read -> 2 fail; ARRAY read of include_subcategories broken -> 2 roll-up cases fail.

## Tried and ruled out
- Regenerating docs screenshots here: needs a prod+demo stack with internet for logos/rates; declined, left for the maintainer's capture run.

## Watch out
- closePeriod returns the CLOSED period, not the one it opens; look the new OPEN one up by status.
- `npm run test:integration -- <pattern>` runs every suite; call jest with --config ./test/jest-e2e.json --testPathPatterns and DATABASE_* for a postgres:16 container on 54329.
