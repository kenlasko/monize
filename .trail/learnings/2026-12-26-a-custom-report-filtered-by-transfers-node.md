---
title: "A custom report filtered by Transfers still needs Include transfers: the builder ticks it, the server never infers it"
author: Node
date: 2026-12-26
branch: claude/issue-3320
cost: { minutes: 12, tokens: 186243 }
id: l-347e5917
scope: repo
status: active
src: agent
touches:
  - docs/specs/transfer-categories.md
  - frontend/src/components/reports/CustomReportForm.test.tsx
  - frontend/src/components/reports/CustomReportForm.tsx
  - website/docs/reports.html
  - website/docs/reports.md
  - website/docs/search-index.json
  - backend/src/reports/category-condition.ts
  - backend/src/reports/reports.service.spec.ts
  - backend/src/reports/reports.service.ts
  - backend/test/integration/report-custom-net-and-search.integration.spec.ts
---

## Decided
Issue #3320: the custom report filter builder offers Uncategorized and Transfers as category values that are not ids. The server now reads them apart from the real ids. Choosing Transfers ticks Include transfers in the builder, the rule Transfer categories already followed; the server does not switch it on by itself, because a saved report means what it says.

In the code: `readCategoryCondition` (backend/src/reports/category-condition.ts), used by `applyFilterGroups` and `readPostingRows` in backend/src/reports/reports.service.ts; `handleFilterGroupsChange` in frontend/src/components/reports/CustomReportForm.tsx; docs/specs/transfer-categories.md section 8.1.

## Tried and ruled out
Having the server include transfers whenever the filter names Transfers: it contradicts the settled rule in the transfer categories spec.

## Watch out
- A report saved with Transfers before the fix, with Include transfers off, now runs but shows no transfers until its owner ticks the box.
- Two queries read the category filter, the ledger one and the investment posting one. Fixing only the first still fails the report.
- Mocked unit tests stayed green through this bug; only PostgreSQL refuses the value, so cover filter values in the integration spec.
