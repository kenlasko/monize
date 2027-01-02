---
title: "Everything the pages remember is kept per user by swapping it at sign-in, not cleared at sign-out"
author: Node
date: 2026-12-30
branch: claude/issue-3442
cost: { minutes: 7, tokens: 74791 }
id: l-a91f910d
scope: repo
status: active
replaces: l-69d8060c
src: agent
touches:
  - docs/frontend/api-and-cache.md
  - frontend/src/components/settings/DangerZoneSection.test.tsx
  - frontend/src/components/settings/DangerZoneSection.tsx
  - frontend/src/lib/clear-data-local-storage.test.ts
  - frontend/src/lib/clear-data-local-storage.ts
  - frontend/src/lib/transaction-filters.ts
  - frontend/src/store/authStore.test.ts
  - frontend/src/store/authStore.ts
---

## Decided
- Ken (PR #3443) asked for all pages, not just Transactions. At sign-in, a different user's filters, searches, picked accounts and periods are set aside under that user's id and the new user's own come back. Investments filters now work this way too, instead of being cleared at sign-out.
- What moves is everything the data wipe would clear, so there is one list of display and session keys and a new filter needs no registration.
- Values with no recorded owner (left from before this change) are dropped once.
- In the code: adoptUserLocalStorage in frontend/src/lib/user-local-storage.ts, isKeptAfterDataWipe in clear-data-local-storage.ts, called by login() in authStore.

## Tried and ruled out
- Clearing at sign-out: an expired session also signs out, so the same user would lose their filters each time.
- Switching at sign-out or in setUser: an expired session signs out before the profile loads, and while acting for someone else the loaded profile is the account owner's, not the signed-in user's.
- A list of filter keys to move: every new page would have to remember to join it.

## Watch out
- A persisted store must be on the kept list: its value is also in memory, so moving its key would not change the screen and the next write would bring the old value back. The persisted storage guard test checks this.
