---
title: "A custom report's tag filter hides a row's other tags, so a pivot's tag key axis reads tags apart from the filter"
author: Node
date: 2026-12-17
branch: claude/issue-3095
cost: { minutes: 99, tokens: 901263 }
id: l-484646c6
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
Issue #3095 (pivot tables in custom and investment reports). A custom report's tag condition is a WHERE on the joined `tags` / `splitTags` aliases, so TypeORM hydrates each returned row with only the tags the filter named. That is deliberate for the one-axis Tag grouping (and a pivot's TAG axis keeps it), but a TAG_KEY axis needs the row's other tags: under a "Vacation" filter, `Project:Trip A` was invisible and every line landed under "No value". The pivot now loads every transaction's and split line's tags into an index (`loadAllLineTags`) only when a TAG_KEY axis meets a tag or tagPattern filter, and only the TAG_KEY axis reads it.

A pivot's count counts transactions on every axis (netLinesOf(tx, false)), unlike the one-axis category grouping, which counts lines; the grand total's count then equals the headline's.
The Savings Rate E2E test hovered the chart at its bounding box's middle. After the report toolbar moved to its standard two-row layout (#3098), that point sits below the 720px viewport, a pointer moved off-screen hovers nothing, and the tooltip never opened (failed on every retry; unrelated to the PR that hit it). Fix: scrollIntoViewIfNeeded() on the chart before boundingBox().

## Tried and ruled out
Replacing the loaded rows with re-tagged copies: the TAG axis beside a TAG_KEY axis then listed every tag, so the same TAG axis showed different headers depending on the other axis.
A PivotAxis class holding Maps: process-local-state.guard.spec.ts fails any class-scope Map; the axis is a factory (createPivotAxis) with closure-local indexes instead.
A mutable href cache inside useMemo in the viewer: the React compiler lint (react-hooks/immutability) refuses it; the memoizing function lives in lib (pivotDrillDownHrefs) and the component only memoizes its creation.
`docker compose up --build` of the e2e stack: building the frontend and backend images in parallel killed BuildKit (memory). Build `frontend` alone first, then the rest, then `up -d --wait`.

## Watch out
Unit specs build transactions in memory with full tags and cannot see the hydration trap; only an integration spec against PostgreSQL does.
In the code: backend/src/reports/report-pivot-tags.ts, backend/test/integration/report-custom-pivot.integration.spec.ts, frontend/src/lib/pivot-table.ts (pivotDrillDownHref keeps the report's tag filter and ANDs a header's tags as a tag:= term).
Any other spec that does mouse.move from a boundingBox can break the same way when a page above the chart grows.
In the code: e2e/tests/savings-rate-incomplete.spec.ts; ran one spec in the pinned Playwright image as root with --network host, backend NODE_OPTIONS=--max-old-space-size=4096 via a throwaway compose override.
