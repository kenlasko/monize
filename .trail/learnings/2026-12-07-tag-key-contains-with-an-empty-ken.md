---
title: Tag-key contains with an empty term is no condition
author: Ken
date: 2026-12-07
branch: fix/tag-key-filter-empty-contains
cost: { minutes: 6, tokens: 38748 }
id: l-d8a4512f
scope: repo
status: active
src: agent
touches:
  - "backend/src/transactions/tag-key-filter.util.ts#parseTagKeyFilter"
  - "backend/src/transactions/tag-key-filter.util.ts#buildTagKeyFilterClause"
  - frontend/src/components/transactions/TransactionFilterPanel.tsx
  - "frontend/src/hooks/useTransactionFilters.ts#activeFilterCount"
---

Decided: parseTagKeyFilter returns undefined (no filter) for a contains / notContains whose term is empty or whitespace, instead of a 400. Why: TransactionFilterPanel shows the term Input only after the operator is picked, and handleFilterChange reloads on that pick, so the register's first request for every such filter carries tagKey + tagKeyOp=contains and no tagKeyValue. Every REST entry point (register list, export, bulk reportCategoryScope in reportBulkPostings) parses through it, so the rows, hasRegisterContentFilters' balance regime and a bulk edit see the same absence. buildTagKeyFilterClause throws on a blank term rather than bind LIKE '%%', which matched every row carrying the key (contains) or excluded all of them (notContains). Ruled out: a DTO-boundary 400, because the UI sends this state on its own. Watch out: the AI assistant and MCP tools take no tag-key operator filter (the reports' tagKey/tagValue is an exact match, a different filter). useTransactionFilters' activeFilterCount applies the same rule (an unfinished contains is not counted), so a change to one side needs the other.
