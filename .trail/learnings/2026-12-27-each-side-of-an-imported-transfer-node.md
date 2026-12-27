---
title: "Each side of an imported transfer keeps its own account's date, and an edit moves them only when its date really changes"
author: Node
date: 2026-12-27
branch: claude/issue-3336
cost: { minutes: 1, tokens: 3171 }
id: l-ecf1b43c
scope: repo
status: active
replaces: l-f526ebde
src: agent
touches:
  - backend/src/import/qif-transfer-pairing.ts
  - backend/src/import/import-transfer-dedupe.ts
  - backend/src/import/import.service.ts
  - backend/src/transactions/transfer-leg-dates.ts
  - backend/src/transactions/transaction-split.service.ts
---

## Decided
- The maintainer approved on issue 3336: each leg keeps the date its own account states, and the two sides may be up to 7 days apart. Pairing happens over the whole multi-account file before the first row is written, because the exact-date duplicate checks and later re-imports then recognise the second side unchanged.
- An edit compares the date it was sent with the leg that was opened, because the form resends every field. An unchanged date moves neither leg; a new one moves both. The balance decision reads both legs' dates, since either may still be in the future.
- A split's transfer legs are deleted and rewritten whenever its lines are resent, so their dates are read first and carried over. A date-only edit of a split now moves its legs; it used to leave them behind, and carrying dates over would have made that permanent.
- The duplicate checks take the pairing's answer about which row states a split's legs. Working it out again from the ledger removed real transfers of the same amount.

## Tried and ruled out
- Nearest date first: weekly transfers that post 4 days late pair with the previous week and strand two sides.
- As many pairs as possible with no exception for equal dates (what was approved first): a file with transfers on the 8th, 15th and 22nd in one account and the 1st, 8th and 15th in the other imported right before, and now loses one transfer. Asked on the issue whether equal dates should be paired first; read the answer there.

## Watch out
- Once legs carry the other account's date, two transfers that left on different days can arrive on one. Any lookup by receiving date and amount must also compare the sending leg's date.
- Quicken can write several lines of one split as a single row of their total, separately in each receiving account, so anything settled about it is keyed by split and account.
- Transfers between currencies with different dates, and accounts imported from separate files, still count twice. They need their own issue.
- The Duplicate Transaction Finder report leaves transfers out, so it cannot be recommended for finding these.

In the code: backend/src/import/qif-transfer-pairing.ts (pairFileTransfers, matchByDate), backend/src/import/import-transfer-dedupe.ts (SettledSplitLegs), backend/src/import/import.service.ts (cleanupMergedSplitTransfers), backend/src/transactions/transfer-leg-dates.ts, backend/src/transactions/transaction-split.service.ts (moveTransferLegs).
