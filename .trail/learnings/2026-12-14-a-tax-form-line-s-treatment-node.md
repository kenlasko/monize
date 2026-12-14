---
title: "A tax form line's treatment list always shows what a save writes, and writes only a picked treatment"
author: Node
date: 2026-12-14
branch: claude/issue-3045
cost: { minutes: 2, tokens: 17358 }
id: l-24eac764
scope: repo
status: active
replaces: l-43f73269
src: agent
touches:
  - frontend/src/components/taxes/TaxFormsManager.test.tsx
  - frontend/src/components/taxes/TaxFormsManager.tsx
  - frontend/src/components/taxes/useLineCategories.ts
  - website/docs/search-index.json
  - website/docs/taxes.html
  - website/docs/taxes.md
  - frontend/src/lib/tax-line-categories.ts
---

## Decided
- Ken (issue #3045): the line row's tax treatment and percentage are "another place to enter the same details" as the category form, written to every ticked category.
- Until the user picks a treatment, the list follows the selection: the treatment the ticked categories share, or "Keep each category's tax treatment" when they differ, and a save writes no treatment. Only a picked treatment is written. An empty percentage keeps each category's own.
- Only treatments every ticked category's type takes are offered; a picked treatment the selection stops taking resets to the shared value.

## Tried and ruled out
- Fixing the starting value when the edit opens and leaving it there: ticking a category with another treatment left the list showing a treatment the save did not write (reviewer finding).

## Watch out
- The backend's resolveCategoryTaxFields gives a category its type's default treatment whenever taxInclude: true arrives without one, so "Not set" cannot hold for a category newly switched on; the planner sends no null there.

In the code: frontend/src/lib/tax-line-categories.ts (planLineCategoryChanges, sharedTaxTreatment), NameRow changeCategories in frontend/src/components/taxes/TaxFormsManager.tsx, LineTaxTreatmentFields.tsx.
