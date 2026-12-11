---
title: "New support-backup scrub rules go in a side file merged through the shared-refs helper, because the integrity file sits at the 800-line ceiling"
author: Ken
date: 2026-12-11
branch: feat/category-tax-groups
cost: { minutes: 10, tokens: 58612 }
id: l-87cc4781
scope: repo
status: active
src: agent
touches:
  - docs/future-plans/category-tax-groups-tasks.md
  - docs/future-plans/category-tax-groups.md
  - backend/src/i18n/locales/en/categories.json
  - backend/src/i18n/locales/xx/categories.json
  - backend/src/import/mny/__fixtures__/mny-row-builders.ts
  - backend/src/import/mny/map/map-category-attributes.spec.ts
  - backend/src/import/mny/map/map-category-attributes.ts
  - backend/src/import/mny/mny-inspect.spec.ts
  - backend/src/import/mny/mny-inspect.ts
  - backend/src/import/mny/model/mny-rows.ts
---

## Decided
- A new table's referential-scrub rules and masked-name dedupe entries live in their own side file. The rules merge in through the shared-refs helper and the dedupe entries spread into the dedupe map, so the integrity file gains at most two lines.

## Tried and ruled out
- Wrapping the REFS expression in a second merge call inside the integrity file: prettier re-indents the whole ~450-line map. That is a noisy diff, and it pushed the file to 817 lines.
- A separate `const REFS = withRefs(CORE_REFS)` line: one line over the ceiling (801), which the backup module-shape spec refuses. Its grandfather list is shrink-only.

## Watch out
- The backup guards that list files shell out to `git ls-files`. In a container without git they fail with "git: not found", which looks like a real failure; run them as root with git installed.

In the code:
- backend/src/backup/support-backup/support-backup-integrity.ts (799 lines after this change; ceiling 800, checked by backend/src/backup/module-shape.spec.ts)
- backend/src/backup/support-backup/support-backup-shared-refs.ts: `withSharedSupportRefs` now also applies `withRefs` from support-backup-refs.category-tax.ts
- The pattern to copy: support-backup-refs.category-tax.ts (REFS rules + UNIQUE_MASKED_TEXT) and support-backup-rules.category-tax.ts (column keep/mask/drop rules)
