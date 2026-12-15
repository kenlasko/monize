---
title: "Retirement accounts ship one phase per pull request off main, with no GitHub tracker issues"
author: Ken
date: 2026-12-15
branch: feat/retirement-accounts-phase1
cost: { minutes: 22, tokens: 213361 }
id: l-9e766d59
scope: repo
status: active
src: agent
touches:
  - docs/future-plans/retirement-accounts-tasks.md
  - docs/specs/retirement-accounts.md
  - docs/future-plans/retirement-accounts.md
  - backend/src/i18n/locales/de/errors.json
  - backend/src/i18n/locales/es/errors.json
  - backend/src/i18n/locales/fr/errors.json
  - backend/src/i18n/locales/hi/errors.json
  - backend/src/i18n/locales/id/errors.json
  - backend/src/i18n/locales/it/errors.json
  - backend/src/i18n/locales/ja/errors.json
---

## Decided
- On 2026-12-14 Ken approved the retirement accounts spec with all nine section 15 choices as written.
- No tracker or sub-issues for this feature: each phase's PR links the plan instead.
- One phase per PR, based on main. The next phase starts only after the previous phase's PR has merged.
- The RLS enforcement suite seeds one row in every user-owned table, filling columns with counting integers. A column with a range CHECK, such as a tax year limited to 1900-2100, rejects those values. The seeding then fails, and all 41 tests fail with it, not just the new table's.
- The fix is a production-shaped value for that table in the seeder's override map, not a change to the CHECK.

## Tried and ruled out
- A tracker plus one sub-issue per phase (the usual flow for multi-PR features): Ken chose to work straight from the plan.
- Stacking phases 1-4 as dependent PRs: retargeting a stack has stranded PRs before, when a merged branch was deleted.

## Watch out
- Each phase is built by subagents on models matched to the task. The main session reviews each diff and commits between tasks.

In the code:
- Plan: docs/future-plans/retirement-accounts.md and retirement-accounts-tasks.md; spec docs/specs/retirement-accounts.md (approval commit cce1e68ee).
- Phase 1 branch: feat/retirement-accounts-phase1, worktree /home/ken/monize-retirement.
- The suite's buckets are found from the catalog by the user_id column, so a new table joins them with no edit. The only place it can break is this seeder.
- It shows up only in the integration run against a real database; no unit spec loads the seeder.

- backend/test/helpers/rls-catalog.ts, PRODUCTION_SHAPED_VALUES (retirement_plan_years and retirement_plan_limit_years: { tax_year: 2026 }).
- backend/test/integration/rls-enforcement.integration.spec.ts
