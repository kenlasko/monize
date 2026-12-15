---
title: "Switching breakdown width carries the window on screen, widened to whole years for the yearly view"
author: Node
date: 2026-12-15
branch: claude/issue-3060
cost: { minutes: 1, tokens: 15041 }
id: l-dcfb5a24
scope: repo
status: active
replaces: l-01f525c3
src: agent
touches:
  - frontend/src/components/reports/MonthlyCategoryBreakdownReport.yearly.test.tsx
  - frontend/src/lib/breakdown-period.test.ts
  - frontend/src/lib/breakdown-period.ts
  - website/docs/reports.html
  - website/docs/reports.md
  - website/docs/search-index.json
  - frontend/src/components/reports/MonthlyCategoryBreakdownReport.tsx
---

## Decided
- Issue #3060 (Ken: no setting, just keep the period): switching Monthly <-> Yearly writes the window on screen into the other width's range as Custom dates. Yearly 2025 opens as Jan-Dec 2025 by month.
- Monthly -> Yearly widens to the whole calendar years the window falls in (1 January to 31 December); carrying the monthly end unchanged left a last year column holding only some months under a whole-year label (review finding). breakdownRequestEnd still caps it before the year in progress unless that year is included.
- "All" is not carried (the monthly width has no All preset), nor a window the other width would show nothing for: the other width keeps its own range.
## Watch out
- Calling the other useReportPeriod's setters from a handler declared before the memos tripped react-hooks/preserve-manual-memoization on an unrelated useMemo; the handler sits just before the component's return.

In the code: carriedBreakdownWindow in frontend/src/lib/breakdown-period.ts; handlePeriodChange in frontend/src/components/reports/MonthlyCategoryBreakdownReport.tsx
