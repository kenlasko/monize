---
title: "Payee filter gets an 'all except these' mode on the register and reports; rows with no payee stay visible"
author: Ken
date: 2026-12-13
branch: feat/payee-filter-exclude-mode
cost: { minutes: 17, tokens: 290879 }
id: l-2191f827
scope: repo
status: active
replaces: l-1616c80d
src: agent
touches:
  - backend/src/transactions/payee-filter.ts
  - frontend/src/lib/payee-selection.ts
  - backend/src/transactions/payee-filter.spec.ts
  - backend/src/reports/dto/create-custom-report.dto.spec.ts
---

## Decided
- "Select all" on the register's payee filter used to send every payee's UUID in the URL and the GET query, and with a few thousand payees that passed Node's 16 KiB header limit. Now Select All with an empty search switches to "all except": the list holds only the payees unticked, sent as `excludePayeeIds`.
- Ken: in exclude mode, transactions with NO payee stay visible ("hide these payees", not "has a payee other than these").
- Scope is the Transactions register (list, chart, export, calendar, bulk select-all) and custom report payee conditions (`exclude: true`). Bills and the Investments cash filter are left as they were: their payee lists are derived from what the page uses, so they are short, and Ken said they don't need it. Categories and tags stay include-only.
- A hand-ticked list is capped at 442 (MAX_FILTER_IDS) with a message pointing at Select All.

## Tried and ruled out
- Treating "all selected" as no filter, or an "any payee" sentinel: neither lets you untick a few.
- Moving the register filters to a POST body: a large API change, unnecessary once the lists are short.

## Watch out
- The SQL is `payee_id IS NULL OR payee_id <> ALL(:ids)`. A bare NOT IN drops the no-payee rows.
- The new controller query param goes LAST in `findAll`/`exportRegister`; the specs call those handlers by position.

In the code: backend/src/transactions/payee-filter.ts, frontend/src/lib/payee-selection.ts, MultiSelect `onSelectionChange`/`exclude`, useTransactionFilters `payeeSelection`, reports.service applyFilterGroups payee case.
