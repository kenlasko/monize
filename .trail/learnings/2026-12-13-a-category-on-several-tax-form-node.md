---
title: "A category on several tax form lines: category_tax_lines and its door"
author: Node
date: 2026-12-13
branch: claude/issue-3016
cost: { minutes: 80, tokens: 787332 }
touches:
  - frontend/src/i18n/messages/de/categories.json
  - frontend/src/i18n/messages/de/import.json
  - frontend/src/i18n/messages/es/categories.json
  - frontend/src/i18n/messages/es/import.json
  - frontend/src/i18n/messages/fr/categories.json
  - frontend/src/i18n/messages/fr/import.json
  - frontend/src/i18n/messages/hi/categories.json
  - frontend/src/i18n/messages/hi/import.json
  - frontend/src/i18n/messages/id/categories.json
  - frontend/src/i18n/messages/id/import.json
---

## Decided
- A category's tax form links live in `category_tax_lines` (form NOT NULL, optional line of that form, optional copy, `position`), UNIQUE NULLS NOT DISTINCT on (category, form, line, copy); every key cascades (issue #3016). Treatment and percentage stay on `categories`.
- All reads and writes go through `backend/src/categories/category-tax-lines.ts`: `loadCategoryTaxLines` (repository API), `assertTaxLinesValid`, `liveTaxLines` (undo/redo), `replaceCategoryTaxLines` (locks the categories FOR UPDATE, deletes, inserts, and mirrors the first link into the superseded `categories.tax_form_*` columns for the previous release). The API field is `taxLines`; a sent list replaces the stored one, max 20.
- Tax Summary: a category is listed under each of its lines, and each line, form and section folds it at most once, so a section is not the sum of its forms.
- Money import keeps every TXSRC link (cap 20, `categoryTaxLineLimit` warning); `duplicateCategoryTaxLine` is no longer raised.

## Tried and ruled out
- ON DELETE SET NULL on the link's line: a nulled link collides with a form-only twin under the unique constraint, and a form delete reaches the link twice in an order the schema cannot choose.
- Dropping the copy in the support backup: two copies of one line collapse to one row; it is masked and deduped instead.
- Removing the old columns from the Category entity: the integration harness copies schema.sql CHECKs onto the entity-built tables and fails on a missing column, so they stay mapped with select/insert/update false.

## Watch out
- `CategoryForm.test.tsx` mocks `zodResolver` to pass values through: schema validation (duplicates, a row with copy but no form) is tested in `categoryFormSchema.test.ts`.
- `src/database/demo-clear.spec.ts` classifies every owner-column table and is not picked up by `test:changed`; run the specs that read schema.sql after adding a table.
- Restoring a backup without `category_tax_lines` copies the categories' one link (`restore-legacy-normalizations.ts`).
