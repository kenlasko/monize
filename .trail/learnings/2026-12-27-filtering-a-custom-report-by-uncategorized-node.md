---
title: "Filtering a custom report by Uncategorized or Transfers needs Category Type All, and Transfers also needs Include transfers: the builder sets both, the server…"
author: Node
date: 2026-12-27
branch: claude/issue-3320
cost: { minutes: 5, tokens: 22684 }
id: l-10709caa
scope: repo
status: active
replaces: l-347e5917
src: agent
touches:
  - backend/test/integration/report-custom-net-and-search.integration.spec.ts
  - docs/specs/transfer-categories.md
  - frontend/src/components/reports/CustomReportForm.test.tsx
  - frontend/src/components/reports/CustomReportForm.tsx
  - website/docs/reports.html
  - website/docs/reports.md
  - website/docs/search-index.json
  - backend/src/reports/category-condition.ts
  - backend/src/reports/reports.service.ts
---

## Decided
Issue #3320: Uncategorized and Transfers are category filter values that are not ids, so the server reads them apart from the real ids. That stopped the server error but was not enough: a new report starts on Category Type Expense, which holds nothing uncategorized and no transfer that is uncategorized or has a Transfer category, so the report came back empty. When a filter newly names one of these values, the builder sets Category Type to All if the current type would leave it out, and ticks Include transfers for transfers. A setting changed afterwards stands. The server infers neither, because a saved report means what it says.

In the code: `readCategoryCondition` (backend/src/reports/category-condition.ts), used by `applyFilterGroups` and `readPostingRows` in backend/src/reports/reports.service.ts; `handleFilterGroupsChange` in frontend/src/components/reports/CustomReportForm.tsx; docs/specs/transfer-categories.md section 8.1.

## Tried and ruled out
- Having the server include transfers or widen the category type whenever the filter names these values: it contradicts the settled rule in the transfer categories spec.
- Ticking only Include transfers: the default Expense type still leaves every such row out.

## Watch out
- A report saved before the fix runs but stays empty of these rows until its owner sets Category Type to All and, for transfers, ticks Include transfers.
- Integration cases that set no category type resolve to All and hide this. Test a report filter with the settings a new report starts on.
- Two queries read the category filter, the ledger one and the investment posting one. Fixing only the first still fails the report.
- Mocked unit tests stayed green through the original error; only PostgreSQL refuses the value.
