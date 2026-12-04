---
title: Stored icons are plain Lucide names; an old name is re-mapped only when it is not itself a Lucide name
author: Ken
date: 2026-12-04
branch: feat/lucide-icon-library
cost: { minutes: 14, tokens: 96948 }
id: l-4c85632f
scope: repo
status: active
src: agent
touches:
  - database/migrations/20261204145327_lucide_icon_names.sql
  - backend/src/backup/restore-legacy-normalizations.ts
  - frontend/src/test/setup.ts
---

## Decided
- Icons stored on categories, tags and custom/investment reports are bare Lucide names, with no namespace prefix. The old 32 hand-drawn names are migrated in three places: a DB migration, a restore normalization for backups whose producedBy marker predates it, and a render-time map in the frontend.
- The render-time map applies only when the value is NOT a Lucide name. Four old names are also Lucide names that draw something different (bolt = hardware bolt, not lightning; chart-bar = horizontal; cog; computer). Re-mapping them at render would break an icon picked from Lucide after the switch.
- A restore of a backup with no producedBy marker is not normalized. The migration adds no column, so there is no evidence of the backup's age. Such a backup that holds bolt/cog/computer/chart-bar shows Lucide's glyph until the icon is re-picked; this was accepted because marker-less backups predate 1.19.0.
- The seed emoji are converted too (Ken, 2026-12-04). Before this they all rendered the bar-chart fallback.
- lucide-static is pinned to an exact version: an upgrade that drops a name silently turns stored icons into the fallback.

## Tried and ruled out
- A temp table inside the SQL rename function: the runtime role may lack TEMP during a restore. It uses two paired text arrays unnested in each UPDATE instead.
- lucide-react for the picker: a picker needs every icon at runtime, and its full-set export is larger than lucide-static's icon-nodes.json.

## Watch out
- Adding a restore normalization entry breaks restore-legacy-normalizations.spec cases that assume the previous entry is last or that a given marker runs nothing. Update those assertions; they are not regressions.
- The test setup preloads the icon data so rendered icons are synchronous. The picker test also preloads the tags, or the panel updates outside act().

In the code: frontend/src/lib/icons/{legacy-icon-names,icon-set,icon-search,icon-lists,icon-keywords}.ts; legacy-icon-names.contract.test.ts holds the SQL arrays equal to the TS maps; database/migrations/20261204145327_lucide_icon_names.sql (rename_legacy_icon_names); backend/src/backup/restore-legacy-normalizations.ts; frontend/src/test/setup.ts preload.
