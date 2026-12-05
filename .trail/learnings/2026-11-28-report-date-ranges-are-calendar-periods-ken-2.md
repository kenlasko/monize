---
title: Report date ranges are calendar periods stepped by chevrons; year presets roll only for the current period
author: Ken
date: 2026-11-28
branch: feat/report-period-navigation
cost: { minutes: 1, tokens: 2709 }
id: l-aecc5dfd
scope: repo
status: active
replaces: l-372ad6cc
src: agent
touches:
  - frontend/src/lib/report-period.ts
  - frontend/src/hooks/useReportPeriod.ts
  - frontend/src/lib/budget-report-months.ts
  - backend/src/built-in-reports/year-over-year-window.ts
  - backend/src/budgets/budget-report-window.ts
  - docs/specs/report-period-navigation.md
---

## Decided
- Report presets shorter than a year are calendar periods whose current one runs up to the reader's current day: 1M a calendar month, 3M/6M 3/6 calendar months, 1W a week from weekStartsOn. MTD/YTD step back like-for-like (an earlier period keeps the current day-of-month).
- 1Y/2Y/5Y/10Y: the current period is the last N years of days (1Y = 365 days); every earlier entry is N whole calendar years, one year per step. The maintainer asked for this after first choosing trailing calendar months, so a past year is never split across two entries.
- Step size: 1M/3M/6M one month (the maintainer's 3M example), year presets and YTD one year.
- Lists: 48 entries for the shorter presets; yearly lists reach back to the first year with transactions, read lazily (on first open) from the unfiltered transaction summary.
- Reports only: dashboard widgets and the Investments page keep rolling windows, so the report's 1M is deliberately not the Investments page's 1M.
- Investment reports ask for a period as a dated window from the close before it opens; only 1D on the current day and All keep the server's named preset.
- Budget reports are month-granular: a rolling year drops its first month's sliver of days, so the current 1Y is twelve whole months. Health Score over a range scores the summed budget vs actual as one period, not an average of monthly scores.

## Tried and ruled out
- Rolling windows for every preset, stepped by their own length: rejected; the maintainer's examples were calendar months.
- Whole-period MTD/YTD stepping: makes MTD identical to 1M.
- 1Y as 12 trailing calendar months, stepped a year at a time: replaced because it split past years across entries.
- A fixed 10-year list: the maintainer wanted every year with data reachable.
- Fetching the first transaction date on every report mount: wasteful, and it put an unmocked request into every report test.

## Watch out
- Sending a stepped-back period as a named preset (period: '1m') answers the server's rolling window, a different period. Send dates.
- In Monthly Category Breakdown's yearly view, only the current period counts finished years back from the current year; a stepped-back period opens on its own first year.

In the code:
- frontend/src/lib/report-period.ts (resolveReportPeriod, REPORT_RANGES_*, REPORT_PERIOD_DROPDOWN_DEPTH, yearWindow)
- frontend/src/hooks/useReportPeriod.ts, useFirstDataYear.ts, components/ui/ReportPeriodNavigator.tsx
- frontend/src/lib/budget-report-months.ts; components/investments/portfolio-range-window.ts reportPeriodPortfolioWindow
- backend/src/built-in-reports/year-over-year-window.ts, backend/src/budgets/budget-report-window.ts
- docs/specs/report-period-navigation.md; components/reports/report-period.guard.test.ts
