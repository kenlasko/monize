---
title: "QIF income category import: left-off categories are counted, and the import takes the category lock (supersedes the first #2932 note)"
author: Node
date: 2026-12-08
branch: claude/issue-2932
cost: { minutes: 8, tokens: 72845 }
touches:
  - frontend/src/i18n/messages/de/import.json
  - frontend/src/i18n/messages/es/import.json
  - frontend/src/i18n/messages/fr/import.json
  - frontend/src/i18n/messages/hi/import.json
  - frontend/src/i18n/messages/id/import.json
  - frontend/src/i18n/messages/it/import.json
  - frontend/src/i18n/messages/ja/import.json
  - frontend/src/i18n/messages/ko/import.json
  - frontend/src/i18n/messages/nl/import.json
  - frontend/src/i18n/messages/pl/import.json
---

## Decided
- This supersedes the first #2932 note. That note was wrong to say "QIF has no warning list". `ImportResultDto` carries counters (`categoriesNotFitting`, `bondRowsWithoutSeries`) and `warnings`, and backend/src/import/import-investment-processor.service.ts already uses them.
- A distribution whose mapped `L` category is not the user's Income category is counted in `incomeCategoriesNotFitting`. The count is taken after the row is written whole, and the counter is listed in `ROW_COUNTERS` (backend/src/import/import-context.ts), so a row rolled back to its savepoint leaves no count behind. A category left unmapped is not counted. `CompleteStep` (frontend/src/components/import/CompleteStep.tsx) shows the count for a single file and for the total of a bulk import (summed in frontend/src/hooks/useImportWizard.ts).
- `ImportService` takes `lockCategoryOwnerShared` right after `lockImportedHoldingScopes`, in both the single-file and the full-file transaction. Advisory locks come before row locks, and the holdings lock comes before the category lock. Taking it lazily in `categoryIdForInvestmentHolder` would come after earlier rows' balance row locks.
- Files: backend/src/import/qif-parser.ts, backend/src/import/qif-investment-actions.ts, backend/src/categories/category-row-gate.ts, backend/src/import/import.service.ts.

## Tried and ruled out
- Reporting a left-off category through `warnings`: those are free English server strings. A count with a catalog message is translatable and adds up across a bulk import.

## Watch out
- Two scope extensions came with keeping Money's category half. A Money-form MiscInc, MiscExp or MargInt row now carries its category on its cash row. A full-file import now creates Money-form categories missing from `!Type:Cat`, as Expense.
- en-GB and en-US message files hold overrides only. A new import.json key goes in en plus the 18 translated locales, then `npm run i18n:pseudo`.
