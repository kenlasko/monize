---
title: "The Monthly & Yearly Breakdown PDF prints the table on screen, and wide ranges continue on further pages"
author: Node
date: 2026-12-22
branch: claude/issue-3203
cost: { minutes: 17, tokens: 231432 }
id: l-00ef0ec9
scope: repo
status: active
src: agent
touches:
  - website/docs/images/report-monthly-breakdown.light.png
  - website/docs/images/report-monthly-breakdown.png
  - docs/frontend/financial-figures.md
  - docs/frontend/ui-conventions.md
  - frontend/src/components/reports/MonthlyCategoryBreakdownReport.layout.test.tsx
  - frontend/src/components/reports/MonthlyCategoryBreakdownReport.test.tsx
  - frontend/src/components/reports/MonthlyCategoryBreakdownReport.tsx
  - frontend/src/components/reports/MonthlyCategoryBreakdownReport.yearly.test.tsx
  - frontend/src/components/reports/ReportToolbarActions.tsx
  - frontend/src/components/ui/ExportDropdown.test.tsx
---

## Decided
The breakdown PDF (issue #3203) draws the same table model as the screen with the screen's own cell text, so folds, Summary only, percentages and shading print as shown. The CSV keeps every category whatever is folded. The tagged Balance block below the table is in neither export.
In the code: breakdownPdfRows in frontend/src/lib/category-breakdown-pdf.ts, and the `matrix` option of exportToPdf.

## Tried and ruled out
Splitting the months into several tables by hand: jspdf-autotable's horizontalPageBreak with a repeated name column does it by measured width.

## Watch out
Keep rowPageBreak 'avoid' with horizontalPageBreak: autoTable splits a wrapped row in place, and the later column pages then print the name without its last line.
A full frontend tsc needs NODE_OPTIONS=--max-old-space-size=4096; it runs out of memory at the default heap.
