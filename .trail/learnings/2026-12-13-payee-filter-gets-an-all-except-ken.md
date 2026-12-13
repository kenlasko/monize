---
title: "Payee filter gets an 'all except these' mode: no-payee rows stay visible, payees only, four filters"
author: Ken
date: 2026-12-13
branch: feat/payee-filter-exclude-mode
cost: { minutes: 6, tokens: 64513 }
id: l-1616c80d
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/ui/MultiSelect.tsx
  - frontend/src/hooks/useTransactionFilters.ts
  - frontend/src/lib/transactions.ts
  - backend/src/transactions/dto/bulk-update.dto.ts
---

## Decided
- "Select all" on the payee filter used to put every payee UUID (37 bytes each) into the URL and the GET query string. With a few thousand payees that passes Node's 16 KiB header limit and the page crashes. The fix is an exclude mode, not a longer list: Select all with no search text switches to "all except" with an empty list, and unchecking adds a payee to that list.
- Ken's choice: in exclude mode, transactions with NO payee stay visible. The filter means "hide these payees", not "has a payee, and it isn't one of these".
- Scope: the Transactions register, Bills filter, Investments cash-register filter and Reports filter builder. Categories and tags keep include-only for now, because their hierarchy and split-line handling make exclusion a separate job. The AI/MCP tools are unchanged.
- Select all after typing a search stays in include mode (only the matches). A hand-picked include list is capped at MAX_FILTER_IDS (442).

## Tried and ruled out
- Treating "all payees selected" as no filter: that would also show no-payee rows. It was close to the eventual choice, but it doesn't let you uncheck a few.
- An "any payee" sentinel: it fixes only the select-everything case, not "everything but these".
- Moving the register filters to a POST body: removes the URL limit but is a large API change; not needed once the exclude mode keeps the lists short.

## Watch out
- The exclude filter has to reach the list, summary, monthly totals and the bulk-selection DTO together (see the Dec 7 learning on select-all bulk commands). Otherwise a bulk edit reaches rows the register hides.
- The SQL has to be `payee_id IS NULL OR payee_id <> ALL(:ids)`. A bare NOT IN drops the no-payee rows.

In the code: frontend/src/components/ui/MultiSelect.tsx (handleSelectAll), frontend/src/hooks/useTransactionFilters.ts (updateUrl), frontend/src/lib/transactions.ts (payeeIds.join), backend/src/transactions/dto/bulk-update.dto.ts (MAX_FILTER_IDS); branch feat/payee-filter-exclude-mode.
