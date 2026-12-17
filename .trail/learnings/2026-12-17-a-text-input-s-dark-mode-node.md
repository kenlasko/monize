---
title: "A text input's dark-mode text colour needs the important modifier, or every cell renders white"
author: Node
date: 2026-12-17
branch: claude/issue-3096
cost: { minutes: 63, tokens: 220750 }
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

## Tried and ruled out
Asserting `not.toContain('text-gray-400')` on the planned cell: it matches the base classes' `dark:disabled:text-gray-400`. Assert the exact important class (`text-gray-400!`) instead.

## Watch out
This is the colour case of the known padding/`text-sm` problem with the same global block. Check both themes of a docs capture whenever an input's look carries meaning.

In the code:
- frontend/src/app/globals.css: `.dark [type='text'] { @apply border-gray-600 text-gray-100; }`
- frontend/src/components/budgets/BudgetPlanTable.tsx: the plan cell's `CurrencyInput` className
- frontend/src/components/budgets/BudgetAnnualPlan.test.tsx: the "greys a line's own amount" case
