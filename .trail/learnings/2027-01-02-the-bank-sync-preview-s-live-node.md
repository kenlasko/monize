---
title: "The bank sync preview's live balance only adds up effects the server works out for each row"
author: Node
date: 2027-01-02
branch: claude/issue-3495
cost: { minutes: 1, tokens: 1768 }
id: l-f83a7fcc
scope: repo
status: active
src: agent
touches:
  - backend/src/bank-sync/bank-sync-balance-effects.ts
  - frontend/src/lib/bank-sync-preview.ts
  - backend/src/bank-sync/bank-sync-balance-cases.json
---

## Decided
- The preview sends, for each new and possible-duplicate row, what each decision adds to the account balance. The dialog sums the effects of the keys it sends and works out no rule of its own. Issue #3495.
- A row or an existing transaction dated after the person's day counts for nothing in the balance recompute, and only the server knows that day. So merging onto a transaction entered ahead moves the balance: the merge puts it on the bank's date, which starts counting it.
- A rule cannot move the synced account's amount: a transfer it makes posts its other leg in another account.

## Watch out
- The planner accepts a bank row dated the server's day plus one, so a sum of the row amounts is not the account balance after the import.
- The two layers are held to one shared case file, so a change to the rule starts there.
- The plan for #3485 says a task that adds user-facing strings agrees with the maintainer how its PR passes the locale parity test, because the other locales are left to the last task.

In the code: `bankRowBalanceEffects` in `backend/src/bank-sync/bank-sync-balance-effects.ts`, `previewBalances` in `frontend/src/lib/bank-sync-preview.ts`, cases in `backend/src/bank-sync/bank-sync-balance-cases.json`.
