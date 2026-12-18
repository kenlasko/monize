---
title: "A dashboard widget with its own settings can be added more than once; each copy is keyed by the widget id, then id--n"
author: Node
date: 2026-12-18
branch: claude/issue-3138
cost: { minutes: 3, tokens: 35907 }
id: l-3153d8a4
scope: repo
status: active
replaces: l-862228a0
src: agent
touches:
  - docs/specs/dashboard-edit-mode.md
  - frontend/src/components/dashboard/NetWorthChart.test.tsx
  - frontend/src/components/dashboard/NetWorthChart.tsx
  - frontend/src/components/dashboard/widget-config.ts
  - frontend/src/components/dashboard/WidgetCard.test.tsx
  - frontend/src/components/dashboard/WidgetCard.tsx
  - frontend/src/components/dashboard/widget-meta.test.tsx
  - frontend/src/components/dashboard/widget-meta.tsx
  - frontend/src/components/dashboard/widget-registry.tsx
---

## Decided
Ken on issue #3138 (2026-12-18): only widgets with their own settings repeat (fixed ones like Upcoming Bills, Top Movers, Trivia stay single). The first copy keeps the bare id, later copies are `<id>--<n>`, so stored layouts keep their meaning and the server's `[a-z0-9-]` checks pass with no backend change. A new copy starts at defaults; a removed later copy's slice is deleted on Done.

## Tried and ruled out
- Picking the next copy number from the layout alone: a copy removed and re-added in one visit inherited its stored settings. The page passes the stored config keys too.
- Keeping a later copy's Net Worth bar/stacked view in localStorage under its key: it outlived the copy, so a copy re-added under that key took the old view. Later copies keep it as `chartType` in their server slice.

## Watch out
- Anything per copy must live in the copy's settings slice, or it outlives a removed copy.
- Lookups by widget id (icons, tints) must read the widget from the key, not use the key.
- Trivia must stay non-repeatable while the backend checks `'trivia' = ANY(dashboard_widgets)`.

In the code: frontend/src/components/dashboard/widget-registry.tsx (repeatable, nextWidgetInstanceKey), widget-meta.tsx (widgetIdOfInstanceKey), dashboard-layout.ts (serializeDashboardLayout), NetWorthChart.tsx; docs/specs/dashboard-edit-mode.md section 9.
