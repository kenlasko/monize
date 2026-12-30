---
title: "Remembered transaction filters are kept per user by swapping them at sign-in, not cleared at sign-out"
author: Node
date: 2026-12-30
branch: claude/issue-3442
cost: { minutes: 7, tokens: 147662 }
id: l-69d8060c
scope: repo
status: active
src: agent
touches:
  - frontend/src/lib/transaction-filter-owner.ts
---

## Decided
- Issue #3442: a different user signing in must not see the previous user's Transactions filters or search text, and the same user must keep theirs. The filters stay under their usual keys; at sign-in, a different user's are set aside under that user's id and the new user's own come back.
- Filters with no recorded owner (left from before this change) are dropped once.
- In the code: adoptTransactionFilters in frontend/src/lib/transaction-filter-owner.ts, called by login() in authStore.

## Tried and ruled out
- Clearing at sign-out: an expired session also signs out, so the same user would lose their filters each time.
- Switching at sign-out or in setUser: an expired session signs out before the profile loads, and while acting for someone else the loaded profile is the account owner's, not the signed-in user's.

## Watch out
- A new Transactions filter key must start with TRANSACTION_FILTER_PREFIX or the switch does not move it.
- The Accounts, Bills and report filters are still shared by every user of a browser; the Investments ones are cleared at sign-out.
