---
title: Switching breakdown width carries the window on screen as a Custom range
author: Node
date: 2026-12-15
branch: claude/issue-3060
cost: { minutes: 6, tokens: 82005 }
id: l-01f525c3
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/reports/MonthlyCategoryBreakdownReport.tsx
  - frontend/src/components/reports/MonthlyCategoryBreakdownReport.yearly.test.tsx
  - frontend/src/lib/breakdown-period.test.ts
  - frontend/src/lib/breakdown-period.ts
  - website/docs/reports.html
  - website/docs/reports.md
  - website/docs/search-index.json
---

## Decided
- Issue #3060 (Ken: no setting, just keep the period): switching Monthly <-> Yearly writes the window on screen (snapped start, last day shown) into the other width's range as Custom dates, so yearly 2025 opens as Jan-Dec 2025 by month.
- "All" is not carried (the monthly width has no All preset), and neither is a window the other width would show nothing for (monthly window inside the current year with Include current year off): the other width keeps its own range rather than opening empty.
## Watch out
- Calling the other useReportPeriod's setters from a handler declared before the memos tripped react-hooks/preserve-manual-memoization on an unrelated useMemo; the handler sits just before the component's return.

In the code: carriedBreakdownWindow in frontend/src/lib/breakdown-period.ts; handlePeriodChange in frontend/src/components/reports/MonthlyCategoryBreakdownReport.tsx
