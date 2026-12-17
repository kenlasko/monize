---
title: "A text input's dark-mode text colour needs the important modifier, or every cell renders white"
author: Node
date: 2026-12-17
branch: claude/issue-3096
cost: { minutes: 90, tokens: 344462 }
id: l-e2625203
scope: repo
status: active
src: agent
touches:
  - e2e/docs-screenshots/budgets.spec.ts
  - e2e/docs-screenshots/reports.spec.ts
  - website/docs/budgets.html
  - website/docs/budgets.md
  - website/docs/images/budget-annual-plan.light.png
  - website/docs/images/budget-annual-plan.png
  - website/docs/images/report-budget-annual.light.png
  - website/docs/images/report-budget-annual.png
  - frontend/src/components/budgets/BudgetAnnualPlan.test.tsx
  - frontend/src/components/budgets/BudgetPlanTable.tsx
---

## Decided
A muted (grey) value in a text input must be written as `text-gray-400! dark:text-gray-500!`. The global dark rule for text inputs sets `color` outside Tailwind's layers, so a plain `dark:text-gray-500` loses: light mode looks right and dark mode silently paints every value white. Found only by looking at the dark docs screenshot of the annual plan grid; unit tests passed.
A test that deletes a budget line removes the line's period records first, and then asserts the cascade it actually exercises (the month amounts, whose entity declares onDelete CASCADE). It does not alter the schema to match production.
When CI fails a guard that the branch's copy of the test file does not contain, the guard came from main. Merge origin/main into the branch (a plain merge, as other branches here do), then fix the code to meet the guard. The fix may need components that exist only on main.

## Tried and ruled out
Asserting `not.toContain('text-gray-400')` on the planned cell: it matches the base classes' `dark:disabled:text-gray-400`. Assert the exact important class (`text-gray-400!`) instead.
Deleting the line directly: it fails with a foreign key violation from budget_period_categories, because that entity relation declares no onDelete, although database/schema.sql cascades it.
Adding the new file to the guard's exception list: the list is shrink-only. The new report table was a real report toolbar and had to use the shared layout.

## Watch out
This is the colour case of the known padding/`text-sm` problem with the same global block. Check both themes of a docs capture whenever an input's look carries meaning.

In the code:
- frontend/src/app/globals.css: `.dark [type='text'] { @apply border-gray-600 text-gray-100; }`
- frontend/src/components/budgets/BudgetPlanTable.tsx: the plan cell's `CurrencyInput` className
- frontend/src/components/budgets/BudgetAnnualPlan.test.tsx: the "greys a line's own amount" case
A cascade proved in an integration spec is the entity's cascade, not necessarily schema.sql's. The budget undo spec instead rewrites every foreign key to budgets as ON DELETE CASCADE in a beforeAll; copy that when a test needs the production cascade itself.

- backend/test/integration/budget-monthly-plan.integration.spec.ts ("goes with its line when the line is deleted")
- backend/test/integration/budget-create-undo.integration.spec.ts (the beforeAll that re-adds the budgets foreign keys with CASCADE)
Before calling a long-running branch done, diff origin/main's guard tests against the branch's (`git log <merge-base>..origin/main`). A docs screenshot of a screen the fix changes must be retaken from a stack built after the merge.

- frontend/src/test/ui-conventions.test.ts: "a report's toolbar puts its controls in one order" (issue #3098)
- frontend/src/components/reports/ReportToolbar.tsx: account, dateRange, view, actions, children slots
- frontend/src/components/reports/BudgetAnnualComparison.tsx: year stepper as dateRange, export as actions
