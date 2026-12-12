---
title: "New support-backup scrub rules go in a side file merged through the shared-refs helper, because the integrity file sits at the 800-line ceiling"
author: Ken
date: 2026-12-11
branch: feat/category-tax-groups
cost: { minutes: 261, tokens: 964519 }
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
Retake documentation pictures against docker-compose.e2e.yml (it builds both images from the branch and already lifts the rate limits) with a small override file, rather than the published images in docker-compose.prod.yml, so the pictures show the branch's UI.

## Tried and ruled out
- Wrapping the REFS expression in a second merge call inside the integrity file: prettier re-indents the whole ~450-line map. That is a noisy diff, and it pushed the file to 817 lines.
- A separate `const REFS = withRefs(CORE_REFS)` line: one line over the ceiling (801), which the backup module-shape spec refuses. Its grandfather list is shrink-only.

## Watch out
- The backup guards that list files shell out to `git ls-files`. In a container without git they fail with "git: not found", which looks like a real failure; run them as root with git installed.

In the code:
- backend/src/backup/support-backup/support-backup-integrity.ts (799 lines after this change; ceiling 800, checked by backend/src/backup/module-shape.spec.ts)
- backend/src/backup/support-backup/support-backup-shared-refs.ts: `withSharedSupportRefs` now also applies `withRefs` from support-backup-refs.category-tax.ts
- The pattern to copy: support-backup-refs.category-tax.ts (REFS rules + UNIQUE_MASKED_TEXT) and support-backup-rules.category-tax.ts (column keep/mask/drop rules)
- The demo data is not seeded at boot: DEMO_MODE=true only turns demo mode on. Run the seed script inside the backend container. Register the docs admin first (`npm run docs:admin`), because the first account registered becomes the admin.
- Over plain http://localhost every picture carries an "HTTPS Required" banner unless DISABLE_HTTPS_HEADERS=true is set on BOTH the backend and the frontend. A whole capture run was lost to this.
- Restart the backend with DEMO_MODE=false after seeding, or the yellow demo bar is in the pictures. The e2e postgres keeps its data on a tmpfs in its own container, so restarting only the backend keeps it.
- `-g` that names only a later test of a serial describe (budget-wizard-step2) fails: the earlier test that opens the wizard is filtered out. Name the whole serial chain.
- The shared Combobox renders its visible label without tying it to the input, so getByLabel finds nothing; use getByPlaceholder for those fields.

In the code: e2e/playwright.docs.config.ts, e2e/readme/README.md (Prerequisites), backend/src/database/seed.ts (dist/database/seed.js in the image), frontend/src/components/ui/Combobox.tsx.
