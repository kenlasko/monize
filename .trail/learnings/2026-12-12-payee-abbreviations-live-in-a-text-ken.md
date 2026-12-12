---
title: "Payee abbreviations live in a text array on payees, and one database trigger keeps payee and category codes unique together"
author: Ken
date: 2026-12-12
branch: feat/payee-abbreviations
cost: { minutes: 132, tokens: 784667 }
id: l-79d341b5
scope: repo
status: active
src: agent
touches:
  - backend/src/payees/entities/payee.entity.ts
  - backend/src/common/abbreviation-namespace.ts
  - backend/src/payees/payee-abbreviations.util.ts
  - backend/src/transactions/quick-add/quick-add-payee-abbreviation.spec.ts
  - docs/specs/payee-abbreviations.md
  - backend/test/integration/payee-abbreviations.integration.spec.ts
  - database/migrations/20261212195446_payee_abbreviations.sql
  - backend/src/action-history/action-history.service.spec.ts
  - backend/src/action-history/action-history.service.ts
  - backend/src/payees/payees.service.spec.ts
---

## Decided
- Ken (2026-12-12): payee abbreviations are their own list, not import aliases; they share ONE namespace with category abbreviations (a code names one payee or one category, never both); the picker matches the whole code only, ignoring case; built as a single PR with a short spec instead of a plan pair.
- Stored as `payees.abbreviations TEXT[]` (max 10, CHECK) rather than a child table: every payee read, the form save, backup, joint reference data and undo snapshots carry it with no extra plumbing.
- The cross-table rule is a trigger (`enforce_abbreviation_namespace`) on both `payees` and `categories`, serialised per user with `pg_advisory_xact_lock`, raising unique_violation with CONSTRAINT `abbreviation_namespace`. Services pre-check only for a friendly message naming the holder, then map the trigger error to the same 409. Category vs category stays the existing partial unique index.

## Tried and ruled out
- A `payee_abbreviations` table with a unique index: enforces payee vs payee only, still needs the trigger for categories, and needs RLS policy, backup classification and separate endpoints.
- Service-only checks: the Money import, restore and raw SQL writers would bypass them.

## Watch out
- Several existing specs route mocked `manager.query` calls by SQL text (categories.service.classification.spec, category-undo-snapshot.spec, write-category-attributes.spec). Changing the holder lookup SQL breaks them silently with "unexpected query".
- The trigger returns early when the list or code is unchanged, so ordinary payee and category writes take no lock; keep that if you edit it.
- The integration harness installs every migration containing `RETURNS TRIGGER`, so the trigger is live in integration tests without registration.

In the code: database/migrations/20261212195446_payee_abbreviations.sql, backend/src/common/abbreviation-namespace.ts, backend/src/payees/payee-abbreviations.util.ts, docs/specs/payee-abbreviations.md, backend/test/integration/payee-abbreviations.integration.spec.ts
The frontend layer has no prettier dependency or config; only eslint formats it. `npx prettier --write` from frontend/ silently downloads a current Prettier and rewrites files with its defaults (double quotes, wrapped imports), turning a three-line edit of transactions/page.tsx into a 2000-line diff. Formatting there is eslint --fix only.

In the code: backend/package.json has prettier (and `npm run format`); frontend/package.json has none. The pre-commit hook runs prettier only where lint-staged configures it.
