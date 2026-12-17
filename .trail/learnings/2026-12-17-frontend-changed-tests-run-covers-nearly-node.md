---
title: Frontend changed-tests run covers nearly the whole suite once an English catalog or a shared type changes
author: Node
date: 2026-12-17
branch: claude/issue-3096
cost: { minutes: 1, tokens: 1446 }
id: l-af3d1f96
scope: repo
status: active
src: agent
touches:
  - frontend/src/types/budget.ts
  - frontend/src/lib/budgets.ts
  - frontend/scripts/test-changed.mjs
  - frontend/src/components/reports/BudgetVsActualReport.funds.test.tsx
  - backend/scripts/test-changed.mjs
---

## Decided
When a branch edits an English message catalog (`frontend/src/i18n/messages/en/*.json`) or a widely imported module (`frontend/src/types/budget.ts`, `frontend/src/lib/budgets.ts`), run the focused specs plus every guard test explicitly instead of `frontend/scripts/test-changed.mjs`, and use the related run with --bail=1 only to find the first failure.

## Tried and ruled out
`npm run test:changed` after editing the budgets and reports catalogs: Vitest relates every test that loads the message files, about 1,070 of 1,580 files. It ran past 25 minutes and was killed by the timeout with no summary, so the one failure it hit was never printed.

## Watch out
A component newly rendered inside an existing report breaks that report's sibling test files that do not mock it: `BudgetAnnualComparison` inside `BudgetVsActualReport` failed `frontend/src/components/reports/BudgetVsActualReport.funds.test.tsx`. Grep every test file that renders the parent and mock the new child there too.
`backend/scripts/test-changed.mjs` can be killed for memory (exit 137) on this machine; rerun it with fewer workers.

In the code:
- focused alternative: `TZ=UTC npx vitest run --reporter=dot --silent=true <specs> $(git ls-files src | grep -E '(guard[^/]*|ui-conventions)\.test\.tsx?$')`
- first-failure search: `npx vitest related --run --bail=1 --reporter=dot --silent=true <changed files>`
