---
title: "Bills & Deposits filters drop saved ids the dropdowns no longer offer, checked on each fresh load"
author: Node
date: 2026-12-15
branch: claude/issue-3063
cost: { minutes: 6, tokens: 73137 }
id: l-361c33ad
scope: repo
status: active
src: agent
touches:
  - frontend/src/app/bills/page.test.tsx
  - frontend/src/app/bills/page.tsx
  - frontend/src/hooks/useBillsFilters.test.ts
  - frontend/src/hooks/useBillsFilters.ts
  - frontend/src/lib/__tests__/bills-filters.test.ts
  - frontend/src/lib/bills-filters.ts
---

## Decided
Issue #3063: saved Bills & Deposits filter ids (payee, account, category) outlive their records after a clean-start import, so the count kept them while no checkbox showed them, and ticking the new one counted twice. Each fresh server load prunes the saved selections against what the dropdowns offer: payees and accounts used by a schedule, every category, plus the category pseudo-ids (uncategorized, transfer, income, expense).

## Tried and ruled out
Pruning during render or against the page snapshot: the snapshot can be older than the filter, and this project forbids setState in effects. Pruning runs in the refresh callback right after the fresh response lands.

## Watch out
Payee and account options come only from schedules, so a filter on a payee whose last schedule was deleted is also dropped. That is intended, because such a filter matches nothing. Leave the pseudo-ids in the offered set, or the special category filters get wiped.

In the code: frontend/src/lib/bills-filters.ts billsFilterOptionIds / pruneSelectedIds; useBillsFilters pruneAgainst; bills/page.tsx refreshData.
