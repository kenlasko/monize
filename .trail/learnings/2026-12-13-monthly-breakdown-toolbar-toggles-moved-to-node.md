---
title: "Monthly Breakdown toolbar: toggles moved to the export row"
author: Node
date: 2026-12-13
branch: claude/issue-3024
cost: { minutes: 1, tokens: 49516 }
touches:
  - frontend/src/components/reports/MonthlyCategoryBreakdownReport.tsx
---

## Decided
The toolbar in MonthlyCategoryBreakdownReport.tsx is two rows: funds, period switch and date selector on the left (justify-start), then the four toggles with ReportToolbarActions (justify-between).

## Tried and ruled out
Running npx prettier in frontend/ with no node_modules fetched another version and reformatted the whole 2000-line file; reverted.

## Watch out
frontend/ had no node_modules in this worktree, so no tests or lint could run. The new wrapper divs are not re-indented.
