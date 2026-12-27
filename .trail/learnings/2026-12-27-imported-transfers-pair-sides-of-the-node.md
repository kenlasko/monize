---
title: "Imported transfers: pair sides of the same date first, then as many as possible, and let the duplicate checks trust that pairing"
author: Node
date: 2026-12-27
branch: claude/issue-3336
cost: { minutes: 42, tokens: 99980 }
id: l-db4220d2
scope: repo
status: active
replaces: l-ecf1b43c
src: agent
touches:
  - backend/src/import/import-transfer-dedupe.ts
  - backend/src/import/qif-transfer-pairing.spec.ts
  - backend/src/import/qif-transfer-pairing.ts
  - backend/test/integration/import-qif-transfer-dates.integration.spec.ts
  - docs/financial-semantics.md
  - backend/src/import/import-regular-processor.service.ts
  - docs/backend/transactions-and-money.md
  - backend/src/transactions/transactions.service.ts
  - backend/test/integration/transfer-leg-dates.integration.spec.ts
  - backend/src/transactions/transfer-leg-dates.ts
---

## Decided
- The maintainer approved on issue 3336: each leg keeps its own account's date, the sides may be 7 days apart, and sides of one date are paired first, then as many of the rest as possible, then the smallest gaps. Same dates come first so a file that imported right before still does.
- The pairing's answer decides which row states a split's legs. Every check that worked it out again from date and amount removed or dropped some real transfer of the same amount.
- An edit moves the legs only when its date differs from the opened leg's, because the form resends every field. Resent split lines keep the dates their legs held.
Importing a Quicken file (issue #3336): the pairing of transfer sides refuses two split lines as a pair, because each split writes the other account's leg of its own lines, so a line of a Checking split and an equal line of a Visa split both write one whatever the pairing says, and the money is counted twice. A split line's other side is always a whole row, or a row of the split's total.

With that rule the closest-dates search over two sorted lists is no longer enough, because a split line and a row can have to cross another pair. The sorted search still runs first, and its answer is kept when no pair in it is two split lines. Otherwise a general matching runs, adding one pair at a time by the change that adds the fewest days.

## Tried and ruled out
- As many pairs as possible with no exception for equal dates: a weekly transfer missing a side at each end shifts a week along and loses one.
- Nearest date first: weekly transfers that post 4 days late strand two sides.
- Reading "not paired" as "the file has no such row": wrong for transfers between currencies and VOID ones, which are never paired. The pairing names the sides it looked at.
- Settling a split's total by equal dates before looking at its lines: it took another transfer's row when each line had a row of its own days later.
- Matching split lines before whole rows. The importer counts duplicates by skipping the first equal rows of a date, so whole rows have to be paired first within a date.
- Only dropping the pairs of two split lines. A line of each account and a row of each account then keep one transfer where two were possible.

## Watch out
- Hand-picked cases missed most of this. Importing random files in both block orders and comparing each balance with the rows plus the unpaired sides found two bugs in about a minute; do that again after changing the matching.
- Still counted twice, needing their own issue: transfers between currencies with different dates, and accounts imported from separate files.
- Converting a transfer to a split, or back, still puts the new leg on the row's own date.

In the code: backend/src/import/qif-transfer-pairing.ts (pairFileTransfers), backend/src/import/import-transfer-dedupe.ts (settleSplitLeg, placeholderOfLine), backend/src/transactions/transfer-leg-dates.ts, backend/test/integration/import-qif-transfer-dates.integration.spec.ts.
- Test splits in both accounts, in both block orders. Random files with splits in one account only did not show this.
- A separate defect, older than this change: a split whose first line is a transfer names that account on its own row, and the duplicate check then reads the split's total as a transfer. A split is skipped whole when its total equals another transfer that reached the account that day.
- An export taken while a payment is between two accounts, followed by a newer full export, still records the payment twice. The first import dated both legs alike, and the pairing reads one file and no recorded row.

In the code: backend/src/import/qif-transfer-matching.ts (matchSides, matchAcrossKinds), backend/src/import/qif-transfer-pairing.ts (recordPairs, pairedFirst), backend/src/import/import-transfer-dedupe.ts (isDuplicateTransfer), backend/test/integration/import-qif-transfer-dates.integration.spec.ts ("splits in both accounts").
