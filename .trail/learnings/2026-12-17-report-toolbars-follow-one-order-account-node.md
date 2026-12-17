---
title: "Report toolbars follow one order: account and date left, view switch and export right, everything else on a second row"
author: Node
date: 2026-12-17
branch: claude/issue-3098
cost: { minutes: 71, tokens: 347549 }
id: l-c1f6b48a
scope: repo
status: active
replaces: l-91283a7e
src: agent
touches:
  - website/docs/images/custom-report-builder.light.png
  - website/docs/images/custom-report-builder.png
  - website/docs/images/report-budget-health-score.light.png
  - website/docs/images/report-budget-health-score.png
  - website/docs/images/report-budget-vs-actual.light.png
  - website/docs/images/report-budget-vs-actual.png
  - website/docs/images/report-cash-flow-sankey.light.png
  - website/docs/images/report-cash-flow-sankey.png
  - website/docs/images/report-chart-table.light.png
  - website/docs/images/report-chart-table.png
---

## Decided
Issue #3098 (Ken, Dec 2026) standardised every report toolbar, superseding the Dec 12 rule that the category-group picker sits right after the account picker. First row: the scope picker (account picker; where a report has none, the picker that chooses its subject: budget, loan, securities), then the date selector (range buttons, month stepper, year or as-of field), then at the right the chart/table (or calendar/list) switch and refresh/export. Every other control (group picker, By category/By group, tag controls, series and metric switches, Recalculate, links) goes on a second row at the left; with no date selector those controls follow the scope picker on the first row. Interpretations not spelled out in the issue: a budget/loan/security picker fills the account slot, and Recalculate (Net Worth) is not "Refresh".
Beside a taller control (a chart/table switch), Refresh grew to the row's height but the CSV+PDF Export dropdown did not. The dropdown's button sits in a `relative inline-block` wrapper; `h-full` on the button resolves against that unsized box, so it did nothing. The wrapper now gets `h-full` through `containerClassName`.

## Tried and ruled out
A single flex-wrap row with the trailing group as a sibling of the pickers: a wide picker (Security Performance, Portfolio Value) pushed refresh/export onto a line of their own, against the issue's "always on the first row". The leading group now has a zero flex basis so it wraps inside itself. Stretching the trailing group over the row drew the export as tall as two wrapped lines; it is pinned to the top with its own height.

## Watch out
A control that renders null (TaggedFundsControls, ReportCategoryGroupSelect, TagKeyBreakdownSelect) still counts as a child, so the second row hides with `empty:hidden`. A control that only applies in one view still keeps its box (`invisible`), as before.

In the code: frontend/src/components/reports/ReportToolbar.tsx (slots account/dateRange/view/actions, children = the rest, align center|stretch|baseline|end); guard in frontend/src/test/ui-conventions.test.ts "a report's toolbar puts its controls in one order" with a short exception list (ReportChart, MonteCarloReport, UncategorizedTransactionsReport, LoanAmortizationReport, AccountBalancesControls); docs/frontend/ui-conventions.md.
A height or width class meant for the export must go on both `className` (the button) and `containerClassName` (the dropdown's wrapper); the single-format forms have no wrapper, so a test of only the PDF form misses this.

In the code: frontend/src/components/reports/ReportToolbarActions.tsx passes containerClassName="h-full w-full sm:w-auto" to ExportDropdown; regression test in ReportToolbarActions.test.tsx renders refresh + CSV + PDF.
