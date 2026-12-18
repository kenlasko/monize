---
title: A grouped custom report sorted by its own grouping column orders by the row label
author: Node
date: 2026-12-18
branch: claude/issue-3125
cost: { minutes: 6, tokens: 82558 }
id: l-57f41b3f
scope: repo
status: active
src: agent
touches:
  - backend/src/reports/reports.service.spec.ts
  - backend/src/reports/reports.service.ts
---

## Decided
- Issue #3125: grouped rows (tag, category, payee) hold the group's name only in `label`; the per-transaction fields (`tags`, `category`, `payee`) are empty on them, so sortData tied every row and the amount order showed through. A sort by the column the report is grouped by now maps to LABEL.
## Watch out
- Only the three groupings whose column names the dimension are mapped. Sorting a grouped report by an unrelated transaction column (e.g. Memo on a by-month report) is still a no-op. Time groupings were left out because a period label is not guaranteed to sort as text.
- The issue also asked for click-to-sort on the summary table's headers. That is a separate feature and was not built.
In the code: GROUPED_LABEL_COLUMN in backend/src/reports/reports.service.ts, used where execute resolves report.config.sortBy.
