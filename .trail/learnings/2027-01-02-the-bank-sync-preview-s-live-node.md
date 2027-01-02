---
title: "The bank sync preview's live balance only adds up effects the server works out for each row"
author: Node
date: 2027-01-02
branch: claude/issue-3495
cost: { minutes: 14, tokens: 142241 }
id: l-f83a7fcc
scope: repo
status: active
src: agent
touches:
  - backend/src/bank-sync/bank-sync-balance-effects.ts
  - frontend/src/lib/bank-sync-preview.ts
  - backend/src/bank-sync/bank-sync-balance-cases.json
  - frontend/src/i18n/messages/de/settings.json
  - frontend/src/i18n/messages/es/settings.json
  - frontend/src/i18n/messages/fr/settings.json
  - frontend/src/i18n/messages/hi/settings.json
  - frontend/src/i18n/messages/id/settings.json
  - frontend/src/i18n/messages/it/settings.json
  - frontend/src/i18n/messages/ja/settings.json
---

## Decided
- The preview sends, for each new and possible-duplicate row, what each decision adds to the account balance. The dialog sums the effects of the keys it sends and works out no rule of its own. Issue #3495.
- A row or an existing transaction dated after the person's day counts for nothing in the balance recompute, and only the server knows that day. So merging onto a transaction entered ahead moves the balance: the merge puts it on the bank's date, which starts counting it.
- A rule cannot move the synced account's amount: a transfer it makes posts its other leg in another account.
Part 8 of the bank sync review added its own translations, although the issue said English and the pseudo-locale only, with the other locales left to part 10. The maintainer agreed to this when asked.
The why: the frontend's locale parity check is part of CI, so a part with new English wording and no translations cannot pass it.

## Watch out
- The planner accepts a bank row dated the server's day plus one, so a sum of the row amounts is not the account balance after the import.
- The two layers are held to one shared case file, so a change to the rule starts there.
- The plan for #3485 says a task that adds user-facing strings agrees with the maintainer how its PR passes the locale parity test, because the other locales are left to the last task.

In the code: `bankRowBalanceEffects` in `backend/src/bank-sync/bank-sync-balance-effects.ts`, `previewBalances` in `frontend/src/lib/bank-sync-preview.ts`, cases in `backend/src/bank-sync/bank-sync-balance-cases.json`.
The changed-files test run does not select the parity test, so it stays green while CI fails. Another part that adds wording meets the same conflict.

In the code: `frontend/src/i18n/messages.parity.test.ts`; run it by name after editing any `en/*.json`.

## Tried and ruled out
English plus the pseudo-locale only, as the issue asked: the parity check fails once for every full locale.
