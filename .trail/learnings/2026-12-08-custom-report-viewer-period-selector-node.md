---
title: Custom report viewer period selector
author: Node
date: 2026-12-08
branch: claude/issue-2929
cost: { minutes: 7, tokens: 110088 }
touches:
  - docs/specs/report-period-navigation.md
  - frontend/src/components/reports/CustomReportViewer.test.tsx
  - frontend/src/components/reports/CustomReportViewer.timeframe.test.tsx
  - frontend/src/components/reports/CustomReportViewer.tsx
  - website/docs/reports.html
  - website/docs/reports.md
  - website/docs/search-index.json
---

## Decided
Custom report viewer uses useReportPeriod + DateRangeSelector with a 'saved' pseudo-preset (request {}); picked periods go to the execute endpoint as CUSTOM + resolved dates, All = 1900-01-01.
## Watch out
Fresh worktrees have no node_modules; npm ci --ignore-scripts in frontend takes ~20s.
