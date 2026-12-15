---
title: "A tax form line with no treatment of its own follows its category's, and stays following"
author: Node
date: 2026-12-15
branch: claude/issue-3047
cost: { minutes: 1, tokens: 2024 }
id: l-ba82962d
scope: repo
status: active
src: agent
touches:
  - backend/src/categories/category-classification.ts
  - backend/src/built-in-reports/tax-summary-sections.ts
  - frontend/src/components/categories/categoryFormSchema.ts
---

## Decided
Issue #3047 (Ken approved): each category_tax_lines link has its own tax_treatment and tax_percentage, backfilled from the category; the category's own columns stay. NULL on a link means "follow the category's treatment and percentage", which keeps links written by the previous release, old backups and legacy restores meaningful with no normalization.
- Writes: a request line with taxTreatment absent keeps the stored link's (same form|line|copy); a new link takes the category's treatment as the write leaves it (after a move's clear). A percentage sent alone claims under the treatment the line keeps.
- The category form shows a NULL link as its "Same as the category (X)" option, never pre-filled with the category's values, because a pre-filled row saves as a fixed copy and the line stops following the category.
- CT-7 (deductible/credit transfers only into a tax-advantaged account) is decided per line, not per category: the Tax Summary read returns from_tax_advantaged / to_tax_advantaged and transferRefusal applies each placement's treatment.

## Tried and ruled out
- Keeping the CT-7 filter in SQL on categories.tax_treatment: an informational category with a deductible line counted RRSP withdrawals as deductible.
- Dropping the category-level treatment: a category on no line and every older writer still need it.

## Watch out
- A move clears unfit link treatments (clearUnfitLinkTreatments); the preview (withoutUnfitTreatment), the response's taxLines/clearedValues (field taxLineTreatment) and the undo (restoreClearedDescendants, keyed by form/line/copy) must all show the same clear.

In the code: backend/src/categories/category-classification.ts (keepStoredLinkFields, resolveLinkTreatment, clearUnfitLinkTreatments), backend/src/built-in-reports/tax-summary-sections.ts (linkTreatment, transferRefusal, taxRowOutcome), frontend/src/components/categories/categoryFormSchema.ts (taxLinesToFormValues).
