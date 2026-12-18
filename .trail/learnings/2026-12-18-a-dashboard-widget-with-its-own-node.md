---
title: "A dashboard widget with its own settings can be added more than once; each copy is keyed by the widget id, then id--n"
author: Node
date: 2026-12-18
branch: claude/issue-3138
cost: { minutes: 22, tokens: 227933 }
id: l-862228a0
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/dashboard/dashboard-layout.test.ts
  - frontend/src/components/dashboard/dashboard-layout.ts
  - docs/frontend/ui-conventions.md
  - docs/specs/dashboard-edit-mode.md
  - website/docs/dashboard.html
  - website/docs/dashboard.md
  - website/docs/search-index.json
  - frontend/src/app/dashboard/page.test.tsx
  - frontend/src/app/dashboard/page.tsx
  - frontend/src/components/dashboard/AddWidgetDialog.test.tsx
---

## Decided
Ken on issue #3138 (2026-12-18) took all four recommendations:
- Only widgets with their own settings (range, accounts, chart type/view) repeat; fixed widgets (Favourite Accounts, Upcoming Bills, Top Movers, Favourite Securities, Insights, Favourite Reports, Trivia, Warranties, Budget Status) stay single. Cash Flow Forecast and Credit Utilization Total were not named in the question but have settings, so they repeat too.
- First copy keeps the bare widget id, later copies are `<id>--<n>` (n >= 2): every stored layout keeps its meaning, and the key fits the server's `[a-z0-9-]` patterns, so no backend or migration change.
- A new copy starts at default settings, added from the existing Add Widget dialog (no Duplicate button). A removed later copy's whole settings slice is deleted (sent as null); a removed first copy keeps its non-size settings as before.
- Copies are told apart by the existing custom name/description, no automatic "(2)".

## Tried and ruled out
- Picking the next copy number from the layout alone: removing `x--2` and adding again in one edit visit reused `x--2` and inherited its stored settings. The page passes the stored config keys too.

## Watch out
- Trivia must stay non-repeatable while the backend checks `'trivia' = ANY(dashboard_widgets)`.
- The settings map is capped at 50 keys server-side as well as the layout; the layout is capped in the reducer, the map is not.
- Net Worth's bar/stacked choice is localStorage keyed `dashboard.<instance key>.chartType`.

In the code: frontend/src/components/dashboard/widget-registry.tsx (repeatable, widgetInstanceKey, widgetOfInstanceKey, nextWidgetInstanceKey), dashboard-layout.ts (item.key, serializeDashboardLayout, MAX_DASHBOARD_WIDGETS), app/dashboard/page.tsx (newCopyKey); docs/specs/dashboard-edit-mode.md section 9.
