---
title: "Full Category: Subcategory in Standard register and CSV"
author: Node
date: 2026-12-11
branch: claude/issue-2999
cost: { minutes: 7, tokens: 74292 }
touches:
  - backend/src/transactions/register-export.spec.ts
  - backend/src/transactions/register-export.ts
  - frontend/src/app/transactions/page.tsx
  - frontend/src/components/transactions/TransactionRow.test.tsx
  - frontend/src/components/transactions/TransactionRow.tsx
  - frontend/src/types/transaction.ts
---

## Decided
- TransactionRow now always uses categoryLabelMap (buildCategoryLabelMap) for the pill name; the Standard capsule max width is 240px (CAPSULE_CATEGORY_MAX_WIDTH), the ledger one stays 24rem.
- The Transactions CSV export resolves the label through filters.categoryLabelMap; export rows (backend register-export.ts and the frontend TransactionExportRow) now carry the category id.

## Tried and ruled out
- Looking the category up by name in the export: names are not unique across parents, so the id was added to the export row instead.

## Watch out
- The export row category shape is mirrored in backend/src/transactions/register-export.ts and frontend/src/types/transaction.ts; change both and the spec.
- Fresh worktrees need npm ci --ignore-scripts in frontend/ and backend/ before tsc or the tests will run.
