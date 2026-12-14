---
title: "A category tax form line can count only some payees, or all but some; deleting a named payee is refused"
author: Node
date: 2026-12-14
branch: claude/issue-3044
cost: { minutes: 126, tokens: 789739 }
id: l-fb5f7f7d
scope: repo
status: active
src: agent
touches:
  - backend/src/i18n/locales/de/errors.json
  - backend/src/i18n/locales/es/errors.json
  - backend/src/i18n/locales/fr/errors.json
  - backend/src/i18n/locales/hi/errors.json
  - backend/src/i18n/locales/id/errors.json
  - backend/src/i18n/locales/it/errors.json
  - backend/src/i18n/locales/ja/errors.json
  - backend/src/i18n/locales/ko/errors.json
  - backend/src/i18n/locales/nl/errors.json
  - backend/src/i18n/locales/pl/errors.json
---

## Decided
Issue #3044 (approved on the issue: "Go with the recommendations"). The payee rule sits on the category tax form line link, like the tags from #3021. It is one list per link with a mode: any, only or except. It is stored as rows with an `excluded` flag, and the mode is derived from those rows (no rows means any). A line with tags and a payee rule counts a row only when both admit it. A split line takes its transaction's payee and an investment posting its settlement row's. A row with no payee is dropped under "only" and kept under "except". Payee-excluded rows fold into `untaggedRowCount`, whose name stays.
When a field is added to what a category's tax form lines return (payeeMode and payeeIds in issue #3044), update the database-backed tests that compare the whole list with toEqual. The unit suites pass without the field, so the gap only shows in CI's integration shard.

## Tried and ruled out
Widening a line silently when its payee is deleted (the issue's first proposal). Every payee reference here refuses the delete through the PAYEE_REFERENCE_COUNTS / findPayeeReferences mechanism, and `payee-references.spec.ts` checks every schema FK to payees against the merge moves map. So a tax line naming the payee refuses the delete (kind `categoryTaxLines`, linking to /taxes/forms), and merge moves the rows.

## Watch out
- The MCP tools/list byte budget (`tools-list-budget.spec.ts`) is tight for manage_category_tax_lines. New fields fit only after shortening the descriptions; do not raise the cap.
- `export-table-queries.ts` sits at the backup module-shape 800-line ceiling. The category tax filters' export queries moved to `export-table-queries.category-tax.ts`, which `export-driver-values.spec.ts` parses too.
- The composite FK to payees needed a new `uq_payees_id_user UNIQUE (id, user_id)`.

In the code: migration 20261214201024_category_tax_line_payees.sql; backend/src/categories/category-tax-line.types.ts (taxLineCountsRow, normalizePayeeRule); backend/src/built-in-reports/tax-summary-sections.ts (Placement.rules); frontend/src/lib/tax-summary.ts (ruleKey, drillFilters).
Run the affected integration specs locally before pushing. A throwaway PostgreSQL 18 container on a spare port is enough; the suite builds monize_test itself.

In the code: backend/test/integration/tax-forms.integration.spec.ts compares `taxLines` exactly. Run it with DATABASE_HOST=localhost DATABASE_PORT=55432 DATABASE_NAME=monize_test DATABASE_USER=monize_test DATABASE_PASSWORD=test_password NODE_ENV=test JWT_SECRET=<any 32+ chars>, then `npm run pretest:integration` and `npx jest --config ./test/jest-integration.json --runInBand <spec>`, using the image mirror.gcr.io/library/postgres:18-alpine.
