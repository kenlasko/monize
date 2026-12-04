---
title: Stored icons are plain Lucide names; a backup without the producedBy member is renamed on restore
author: Ken
date: 2026-12-04
branch: feat/lucide-icon-library
cost: { minutes: 104, tokens: 129758 }
id: l-c4fed1ed
scope: repo
status: active
replaces: l-4c85632f
src: agent
touches:
  - docs/future-plans/icon-library-tasks.md
  - e2e/docs-screenshots/categories-and-payees.spec.ts
  - e2e/docs-screenshots/tags.spec.ts
  - website/docs/categories-and-payees.html
  - website/docs/categories-and-payees.md
  - website/docs/images/categories-edit-dialog.light.png
  - website/docs/images/categories-edit-dialog.png
  - website/docs/images/categories-icon-picker.light.png
  - website/docs/images/categories-icon-picker.png
  - website/docs/images/tags-form.light.png
---

## Decided
- Icons on categories, tags and custom/investment reports are bare Lucide names. The old names and seed emoji are migrated in three places: a DB migration, a restore normalization, and a frontend render-time map.
- The render-time map applies only when the value is NOT a Lucide name. bolt, cog, computer and chart-bar are Lucide names that draw something else, so re-mapping them at render would break an icon picked after the switch.
- A restore renames when the producedBy marker predates the migration, or when the producedBy member is missing altogether. Every export since 1.20.0 writes the member (null when it cannot read its ledger), so its absence proves the file is older. A member that is present but unusable is no evidence and is left as stored.

## Tried and ruled out
- Treating every marker-less file as "no evidence": a pre-1.20 backup holding bolt would then draw Lucide's hardware bolt. Review caught it.
- A temp table in the SQL rename function: the runtime role may lack TEMP during a restore. It uses paired arrays instead.

## Watch out
- Keyword and legacy maps are plain objects: look them up with own-key checks, or a name such as "constructor" reaches Object.prototype and crashes the picker.
- The backend tsconfig lib lacks Object.hasOwn; use Object.prototype.hasOwnProperty.call there.
- The e2e docs stack bakes the frontend into its image: rebuild the frontend service after a component change, or a screenshot spec waits on the old UI until it times out.

In the code: restore-legacy-normalizations.ts (lacksProducedByMember); frontend/src/lib/icons/*; database/migrations/20261204145327_lucide_icon_names.sql.
