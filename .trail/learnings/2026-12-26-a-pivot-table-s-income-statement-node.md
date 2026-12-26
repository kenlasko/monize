---
title: "A pivot table's income statement: how a figure's link stays equal to the figure, and why its pinned cells stick a pixel past the edge"
author: Node
date: 2026-12-26
branch: claude/issue-3298
cost: { minutes: 83, tokens: 787040 }
id: l-a5ae1761
scope: repo
status: active
src: agent
touches:
  - frontend/src/i18n/messages/de/reports.json
  - frontend/src/i18n/messages/es/reports.json
  - frontend/src/i18n/messages/fr/reports.json
  - frontend/src/i18n/messages/hi/reports.json
  - frontend/src/i18n/messages/id/reports.json
  - frontend/src/i18n/messages/it/reports.json
  - frontend/src/i18n/messages/ja/reports.json
  - frontend/src/i18n/messages/ko/reports.json
  - frontend/src/i18n/messages/nl/reports.json
  - frontend/src/i18n/messages/pl/reports.json
---

## Decided
- Issue #3298 (Ken agreed to every recommendation): one new pivot field, Income and expenses, instead of a report type of its own; expenses positive for this field only; the whole uncategorized row goes to one side by its net over the report; transfers never in Income, Expenses or Net income; every pivot table scrolls in its own area with its headers pinned.
- A purchase and a transfer leg can hold the same category, so each line's link says which it means (is:transfer or -is:transfer). The register reads both per split line, so a mixed split lists only the right line.
- A section links by category type only while that lists exactly its lines. A report of one category type, a report with its own category filter, or an older subcategory whose type is not its parent's pins the categories the lines hold; where that is impossible too, the figure is no link.
- A report narrowed to one direction or one category type closes on Total, not Net income.

## Tried and ruled out
- Pinning header cells at the exact edge of the scroll box: in the Folio and Money styles half of a collapsed border lies inside the cell and scrolls away with the rows, so rows show through a one-pixel strip. Sticking one pixel past the edge hides it in every style with no colour involved.
- Always linking by the held categories: the register then names a long list instead of "Income", and a long one does not fit the URL.

## Watch out
- Dividends, fees and taxes categorized on an investment transaction count in the figure and are no register row, so there the list adds up to less. That is so for every category report, not a defect of this one.
- The register lists a category with its subcategories and a report's category filter does not, so a filter on a parent alone still opens more. Accepted since issue #2013.
- A picture of a pinned header proves nothing unless the box is really scrolled; folding a group scrolls it too, so set it back before the shot.

In the code: backend/src/reports/report-pivot-income-expense.ts (drillOf, typesListExactly, hasNetIncome), frontend/src/lib/pivot-table.ts (pivotDrillDownHref), frontend/src/components/reports/PivotTable.tsx (PINNED_*_CLASS); report-custom-pivot.integration.spec.ts compares each line with the register it opens.
