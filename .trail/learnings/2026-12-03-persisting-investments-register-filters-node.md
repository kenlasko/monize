---
title: Persisting investments register filters
author: Node
date: 2026-12-03
branch: claude/issue-2737
cost: { minutes: 11, tokens: 84658 }
touches:
  - frontend/src/hooks/useInvestmentData.test.tsx
  - frontend/src/hooks/useInvestmentData.ts
  - frontend/src/lib/investments-page-snapshot.test.ts
  - frontend/src/lib/investments-page-snapshot.ts
  - website/docs/investments.md
---

## Decided
- Brokerage and cash register filters on /investments persist via useLocalStorage in useInvestmentData (keys monize-investments-brokerage-filters, monize-investments-cash-filters). Cash value is merged over EMPTY_CASH_FILTERS so an older stored shape still has all five fields.
- The page snapshot only holds the unfiltered page-1 landing; on mount, a remembered brokerage filter skips the transactions snapshot (isUnfilteredLanding in lib/investments-page-snapshot.ts, shared with rememberTransactionsLanding).
## Tried and ruled out
- Importing countActiveBrokerageFilters from InvestmentTransactionList into the hook: app/investments/page.test.tsx mocks that module without it, so 86 page tests fail.
## Watch out
- useInvestmentData.test.tsx's useLocalStorage mock is key-aware now (mockStoredSelection for the accounts key, mockStoredValues for others, reset in a top-level beforeEach).
