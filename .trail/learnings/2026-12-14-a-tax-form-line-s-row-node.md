---
title: "A tax form line's row sets its categories' tax treatment, writing only a choice the user made"
author: Node
date: 2026-12-14
branch: claude/issue-3045
cost: { minutes: 35, tokens: 134110 }
id: l-43f73269
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/taxes/LineTaxTreatmentFields.tsx
  - frontend/src/components/taxes/TaxFormsManager.test.tsx
  - frontend/src/components/taxes/TaxFormsManager.tsx
  - frontend/src/lib/tax-line-categories.test.ts
  - frontend/src/lib/tax-line-categories.ts
  - website/docs/search-index.json
  - website/docs/taxes.html
  - website/docs/taxes.md
  - website/docs/images/taxes-line-categories.light.png
  - website/docs/images/taxes-line-categories.png
---

## Decided
- Ken (issue #3045) wants the Tax forms & lines line row to offer the same tax treatment and percentage as the category form, so a line can be set up without visiting each category. It is "another place to enter the same details", not a new concept.
- The choice is written to every ticked category. The list starts at "Keep each category's tax treatment" (writes nothing), or at the treatment the line's categories already share; only a choice the user touched is written, so ticking another category in an edit does not overwrite its treatment with the preset.
- Only treatments every ticked category's type takes are offered (mixed income and expense leaves Informational). An empty percentage keeps each category's own percentage.

## Watch out
- The backend's resolveCategoryTaxFields gives a category its type's default treatment whenever taxInclude: true arrives with no treatment. A newly ticked category that was off tax reports gets taxInclude: true, so "Not set" cannot hold for it; the planner sends no null there.

In the code: frontend/src/lib/tax-line-categories.ts (planLineCategoryChanges, taxTreatmentData, sharedTaxTreatment), frontend/src/components/taxes/LineTaxTreatmentFields.tsx, NameRow in TaxFormsManager.tsx.
