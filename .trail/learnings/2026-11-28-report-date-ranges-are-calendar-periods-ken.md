---
title: "Report date ranges are calendar periods stepped by chevrons, not the dashboard's rolling windows"
author: Ken
date: 2026-11-28
cost: { minutes: 1, tokens: 2690 }
id: l-372ad6cc
scope: repo
status: active
src: agent
---

## Decided
- A report's range presets are calendar-aligned periods whose current one runs up to the reader's current day: 1M = a calendar month, 3M/6M = 3/6 calendar months, 1Y/2Y/5Y = 12/24/60 trailing calendar months, 1W = a week from the user's weekStartsOn.
- MTD and YTD step back like-for-like: an earlier period keeps the current day-of-month (Oct 1-28, Jan 1-Nov 28 of the prior year). That is what separates MTD from 1M and YTD from 1Y.
- Step size: 1M/3M/6M move one month per click (the maintainer's own 3M example: Sep-Nov, then Aug-Oct); 1Y/2Y/5Y/YTD move one year; 1W a week; 1D a day.
- The dropdown has a fixed depth: 24 entries (10 for yearly steps), extended to reach a stepped-past period. No earliest-data lookup.
- Calendar periods apply to REPORTS only. The dashboard widgets and the Investments page keep their rolling windows, so the report's 1M is deliberately not the Investments page's 1M.
- Investment reports ask for a calendar period as a dated window measured from the close before it opens (baseline = the day before the period's first day); only 1D on the current day (intraday) and All keep the server's named preset.
- Year Over Year: 2Y-5Y are whole calendar years stepped one year per click; Custom picks a start and an end year; All Time starts at the first year with transactions.
- Budget reports: the endpoints take startMonth/endMonth, the 24-month cap is lifted, and Health Score over a range sums budget vs actual across its months and scores the result as one period (not an average of monthly scores).

## Tried and ruled out
- Rolling windows that shift by their own length (1M = the last 30 days, stepped 30 days): rejected; the maintainer's examples were calendar months.
- Whole-period MTD/YTD stepping (MTD back to all of the previous month): rejected because it makes MTD identical to 1M.
- Stepping 1Y+ one month per click, or whole non-overlapping windows: rejected as tedious or as not matching the 3M example.
- Changing the Investments page and dashboard too: rejected ("reports only").

## Watch out
- Sending a stepped-back period as a named preset (period: '1m') answers the server's rolling window, which is a different period. Send dates.
- The Portfolio Value report does not use intraday for 1W; its intraday fallbackToDaily branches for 1W/MTD/1M are unreachable.

In the code:
- frontend/src/lib/report-period.ts (resolveReportPeriod, REPORT_RANGES_* lists, yearWindow)
- frontend/src/hooks/useReportPeriod.ts, components/ui/ReportPeriodNavigator.tsx, DateRangeSelector periodNav prop
- components/investments/portfolio-range-window.ts reportPeriodPortfolioWindow
- backend/src/built-in-reports/year-over-year-window.ts
- components/reports/report-period.guard.test.ts fails a report on useDateRange
- docs/specs/report-period-navigation.md
