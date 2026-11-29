---
title: "The transactions register and its CSV export read one filter object; sort and the monthly totals chart still don't"
author: Ken
date: 2026-11-29
branch: fix/transactions-export-tag-key-filters
cost: { minutes: 37, tokens: 211689 }
id: l-1cf69f00
scope: repo
status: active
src: agent
touches:
  - frontend/src/app/transactions/page.test.tsx
  - frontend/src/app/transactions/page.tsx
---

## Decided
- The register's list request and the CSV export both spread the page's single filter memo and add only their own date, paging and sort fields, so a new filter cannot reach the list and miss the export (the tag-key filters were missed that way).
- The backend export route already applied every register filter through the same listing resolver; the gap was only the frontend's hand-built params.

## Watch out
- The export still does not send the register's current sort, so the CSV comes out in default date order even though the export endpoint accepts a sort. Already the case before this fix; left for a separate change.
- The Monthly Totals chart request on the same page builds its own subset of filters (no statuses, currencies, attachments or tag-key), so with those filters active the chart sums rows the register hides. Also already the case before this fix; not fixed.

In the code:
- frontend/src/app/transactions/page.tsx: `calendarFilters` memo, `loadTransactions` getAll call, `handleExport`, `getMonthlyTotals` call
- backend export route: GET /transactions/export via resolveRegisterListing
