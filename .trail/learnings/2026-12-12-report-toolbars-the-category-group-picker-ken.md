---
title: "Report toolbars: the category-group picker sits right after the account picker, and switching grouping must not reflow the toolbar"
author: Ken
date: 2026-12-12
branch: fix/report-group-picker-layout
cost: { minutes: 8, tokens: 107427 }
id: l-91283a7e
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/reports/IncomeVsExpensesReport.test.tsx
  - frontend/src/components/reports/IncomeVsExpensesReport.tsx
  - frontend/src/components/reports/ReportCategoryGroupControls.tsx
  - frontend/src/components/reports/SpendingByCategoryReport.test.tsx
  - frontend/src/components/reports/SpendingByCategoryReport.tsx
  - frontend/src/components/ui/ChartViewToggle.test.tsx
  - frontend/src/components/ui/ChartViewToggle.tsx
  - frontend/src/i18n/messages/de/reports.json
  - frontend/src/i18n/messages/en/reports.json
  - frontend/src/i18n/messages/es/reports.json
---

## Decided
Ken asked (Dec 12 2026) that on every report offering category groups, the group picker sits immediately right of the account (or other leading) dropdown, at about half its earlier width, and that flipping By category / By group never shifts the toolbar. Spending by Category was the worst case: its view toggle dropped the pie button whenever a group's share was unknown.

## Watch out
A control that only applies in one view keeps its box: hide it with `invisible` or draw it disabled, never unmount it or change its option list, or the justify-between toolbar reflows.

In the code: ReportCategoryGroupSelect / ReportCategoryGroupViewSwitch in frontend/src/components/reports/ReportCategoryGroupControls.tsx (picker in a w-24 wrapper, placeholder categoryGroupReport.groupsPlaceholder, menuFitsOptions); ChartViewToggle disabledOptions prop.
