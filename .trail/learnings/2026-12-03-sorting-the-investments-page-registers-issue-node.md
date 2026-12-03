---
title: "Sorting the Investments page registers (issue #2723)"
author: Node
date: 2026-12-03
branch: claude/issue-2723
cost: { minutes: 32, tokens: 414633 }
touches:
  - backend/test/integration/investment-register-sort.integration.spec.ts
  - backend/src/securities/investment-register-order.ts
  - docs/frontend/tables-and-registers.md
  - frontend/src/hooks/useInvestmentData.test.tsx
  - frontend/src/hooks/useInvestmentRegisterSorts.ts
  - frontend/src/lib/investment-transaction-sort.test.ts
  - frontend/src/components/investments/InvestmentTransactionList.mobileWrapped.test.tsx
  - website/docs/investments.html
  - website/docs/investments.md
  - website/docs/search-index.json
---

## Decided
- Brokerage sort is server-side: `sortBy`/`sortDirection` on GET /investment-transactions, fields in `backend/src/securities/investment-register-order.ts`, mirrored in `frontend/src/lib/investment-transaction-sort.ts` and pinned by `investment-register-sort.contract.spec.ts`. Tiebreak: date, created_at, id (the old order had no unique key).
- Cash tab reuses the Transactions page's sort machinery on `TransactionList` (`sort`, `rowsSort`, `onSortChange`, `startingBalanceWithheld`, `resolveRegisterSort`) under its own storage key `investments.cash.sort`; brokerage key is `investments.brokerage.sort`. The account detail panel does not sort.
- Headers live in `InvestmentRegisterHead.tsx` (the list file was already over 1000 lines); snapshot helpers moved to `lib/investments-page-snapshot.ts` to keep `useInvestmentData.ts` under 800, and the brokerage snapshot carries its sort.
- "Recent Transactions" became `transactionList.title` = "Transactions"; `page.recentTransactions` was a duplicate and is gone.

## Tried and ruled out
- Ordering Total by the drawn figure (redemption + accrued interest) or Action/Status by translated label: TypeORM's paged join query needs `alias.property` order keys, so it orders by stored columns; documented instead.

## Watch out
- Adopting a new-but-equal sort object into state defeats React's bail-out and trips the act() guard in `useInvestmentData.test.tsx` ("keeps nothing from a failed summary"); use `adoptSort`.
- The resolved sort can change with no click (column hidden, phone card, one account); `useResetPageOnSortChange` resets the page during render, not in an effect.
- `useInvestmentData.test.tsx` mocks `useLocalStorage` for every key, so a stored selection also feeds the sort hooks (resolved back to the default).
