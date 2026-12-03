---
title: "Remembered investment filters: prune and identity clear"
author: Node
date: 2026-12-03
branch: claude/issue-2737
cost: { minutes: 6, tokens: 70595 }
touches:
  - docs/frontend/api-and-cache.md
  - frontend/src/components/layout/DelegationBanner.tsx
  - frontend/src/hooks/useInvestmentData.test.tsx
  - frontend/src/hooks/useInvestmentData.ts
  - frontend/src/lib/identity-session-storage.test.ts
  - frontend/src/lib/identity-session-storage.ts
  - frontend/src/store/authStore.ts
  - website/docs/investments.html
  - website/docs/investments.md
  - website/docs/search-index.json
---

## Decided
- Stale remembered ids on /investments are pruned once per mount by usePruneStaleInvestmentFilters, against the whole catalog (getSecurities(true), payeesApi.getAll('all'), categoriesApi.getAll), and only when a remembered filter names ids. Special category pseudo-ids are kept.
- localStorage keys holding one account's values go in IDENTITY_SCOPED_LOCAL_KEYS (lib/identity-session-storage.ts); clearIdentityScopedLocalStorage runs in logout() and in DelegationBanner before the reload.
## Tried and ruled out
- Pruning against useBrokerageFilterOptions / useCashFilterOptions: those list only the selected accounts' rows and return empty on failure, so they would drop valid filters on an account switch or a failed lookup.
## Watch out
- Editing website/docs/*.md needs `npm run docs:build` in frontend/, or src/test/website-docs.test.ts fails.
- Touching authStore makes test:changed run the whole frontend suite.
