---
title: Select-all bulk commands read every register filter; category expansion returns only own categories
author: Ken
date: 2026-12-07
branch: fix/bulk-select-all-honours-register-filters
cost: { minutes: 1, tokens: 0 }
id: l-a1c03ed2
scope: repo
status: active
src: agent
touches:
  - frontend/src/lib/bulk-selection-filters.ts
  - backend/src/transactions/register-row-narrowing.ts
  - backend/src/common/category-tree.util.ts
  - backend/src/transactions/transaction-bulk-update.service.ts
  - backend/src/transactions/dto/bulk-update.dto.ts
---

## Decided
- The select-all payload is bulkSelectionFilters(calendarFilters, start, end): a spread of the register's own list filters, never a hand list. The hand list had dropped status, entry currency, attachments and the KEY:VALUE tag key, so a select-all reached rows the register hid.
- Status, currency, attachment and tag-key filters are applied by applyRegisterRowNarrowing (register-row-narrowing.ts) in the listing, the balance subquery and the bulk selection; the DTO base RegisterNarrowingFiltersDto is shared by the bulk filter and the report scope.
- getAllCategoryIdsWithChildren is linear and returns only the person's own categories, so it can be EMPTY for a non-empty filter. Every category predicate keys its arm on real ids being named and binds the expansion with = ANY(:ids); keying on expansion.length turns an unknown id into no filter at all (everything selected).
- MAX_FILTER_IDS (442) is the most UUIDs the register's GET can carry (Node 16 KiB headers / 37 bytes), so bulk accepts what the list accepts.

## Ruled out
- Selecting bulk rows through the register's unpaged query: it would widen the uncategorized/transfer arms to split parents (split-bulk-update.md I2) and reach joint partner rows; both wait on product decisions.

## Watch out
- The bulk line-level arms (category, search, tag) must share ONE split alias, as the listing's do; a separate tag alias let line 1's category and line 2's tag select a split the register hid.
- The bulk pipeline's internal resolved-id lists still bind one placeholder per id, so a select-all over ~65k rows fails (before any write).
