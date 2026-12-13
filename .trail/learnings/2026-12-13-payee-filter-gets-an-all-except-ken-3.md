---
title: "Payee filter gets an 'all except these' mode on the register and reports; rows with no payee stay visible"
author: Ken
date: 2026-12-13
branch: feat/payee-filter-exclude-mode
cost: { minutes: 63, tokens: 316707 }
id: l-fa4ede81
scope: repo
status: active
replaces: l-2191f827
src: agent
touches:
  - backend/src/reports/dto/create-custom-report.dto.spec.ts
  - backend/src/reports/dto/create-custom-report.dto.ts
  - backend/src/transactions/dto/bulk-update.dto.spec.ts
  - backend/src/transactions/dto/bulk-update.dto.ts
  - backend/src/transactions/transactions.controller.spec.ts
  - backend/src/transactions/transactions.controller.ts
  - frontend/src/components/reports/FilterBuilder.tsx
  - frontend/src/components/ui/MultiSelect.test.tsx
  - frontend/src/components/ui/MultiSelect.tsx
  - frontend/src/hooks/useTransactionFilters.test.ts
---

## Decided
- "Select all" on the register's payee filter used to send every payee's UUID in the URL and the GET query, and with a few thousand payees that passed Node's 16 KiB header limit. Now Select All with an empty search switches to "all except": the list holds only the payees unticked, sent as `excludePayeeIds`.
- Ken: in exclude mode, transactions with NO payee stay visible ("hide these payees", not "has a payee other than these"). With every payee unticked the box reads "Only transactions with no payee".
- Scope is the Transactions register (list, chart, export, calendar, summary, grouped totals, tag-key breakdown, bulk select-all) and custom report payee conditions (`exclude: true`). Bills and the Investments cash filter are left as they were: their payee lists are derived from what the page uses, so they are short, and Ken said they don't need it. Categories and tags stay include-only.
- Two caps, on purpose. The client caps a payee list (ticked or hidden) at 315, because the page URL percent-encodes each comma (39 bytes per id) and must stay under ~12 KiB. The backend's bulk DTO cap stays at 442 (16 KiB / 37, axios leaves commas bare) because it also bounds the account, category and tag lists, which never pass through the page URL: lowering it to 315 broke bulk edits for users with more than 315 accounts/categories/tags.
- A payee merge drops the merged id from a report's exclude condition instead of swapping it for the survivor, which would hide the survivor.
- The custom report builder does not cap a payee list (include or "all except"): a report is saved in a request body, not a URL. The 315 limit applies only where a list becomes a Transactions URL: the drill-down leaves off any account, category, payee or tag list longer than 315, so the register shows more than the report rather than failing with a 431.
- A group containing "All payees" (an exclude condition with no payees) matches every row, so the drill-down ignores the whole group, as the backend's budget-vs-actual check does.
- Only "all except" payee conditions must hold UUIDs (any version). Include conditions keep their old, looser contract so a report saved earlier still saves when only its name changes.
- Merging payee A into B when a report hides B: A's rows become B's and disappear from that report. Ken has not been asked; it is treated as correct (rows follow the payee they now belong to) and documented under "Merging Payees" rather than given a merge-dialog warning.

## Tried and ruled out
- Treating "all selected" as no filter, or an "any payee" sentinel: neither lets you untick a few.
- Moving the register filters to a POST body: a large API change, unnecessary once the lists are short.
- One shared MAX_FILTER_IDS for client and server (see the two caps above).
- Capping the report builder's payee picker at 315: it blocked large include lists for no reason the report itself has, and older reports already held longer lists.
- Validating every payee condition as UUID v4: it would refuse saves of existing reports with non-v4 ids.

## Watch out
- The SQL is `payee_id IS NULL OR payee_id <> ALL(:ids)`. A bare NOT IN drops the no-payee rows.
- The new controller query param goes LAST in `findAll`/`exportRegister`/`getMonthlyTotals`/`getSummary`/`getGroupedTotals`/`getTagKeyBreakdown`; the specs call those handlers by position.
- An exclude condition with no ids matches every row, so the budget-vs-actual "narrowed" check must not count it (`filterGroupsNarrow`).

In the code: backend/src/transactions/payee-filter.ts, frontend/src/lib/payee-selection.ts, backend/src/transactions/dto/bulk-update.dto.ts MAX_FILTER_IDS, backend/src/payees/payee-json-references.ts repointReportFilters, reports.service filterGroupsNarrow, MultiSelect `onSelectionChange`/`exclude`/`allExcludedLabel`, useTransactionFilters `payeeSelection`.
- MultiSelect's props are a union: one of `onChange` or `onSelectionChange` is required.

In the code: frontend/src/lib/custom-report-links.ts (`fitsUrl`, `matchesEveryRow`), backend/src/reports/dto/create-custom-report.dto.ts `PayeeValuesAreUuids`, backend/src/payees/payee-json-references.ts `repointReportFilters`, website/docs/categories-and-payees.md "What Happens During a Merge".
