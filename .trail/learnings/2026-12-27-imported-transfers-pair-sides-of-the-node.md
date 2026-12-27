---
title: "Imported transfers: pair sides of the same date first, then as many as possible, and let the duplicate checks trust that pairing"
author: Node
date: 2026-12-27
branch: claude/issue-3336
cost: { minutes: 41, tokens: 98273 }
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

## Tried and ruled out
- As many pairs as possible with no exception for equal dates: a weekly transfer missing a side at each end shifts a week along and loses one.
- Nearest date first: weekly transfers that post 4 days late strand two sides.
- Reading "not paired" as "the file has no such row": wrong for transfers between currencies and VOID ones, which are never paired. The pairing names the sides it looked at.
- Settling a split's total by equal dates before looking at its lines: it took another transfer's row when each line had a row of its own days later.

## Watch out
- Hand-picked cases missed most of this. Importing random files in both block orders and comparing each balance with the rows plus the unpaired sides found two bugs in about a minute; do that again after changing the matching.
- Still counted twice, needing their own issue: transfers between currencies with different dates, and accounts imported from separate files.
- Converting a transfer to a split, or back, still puts the new leg on the row's own date.

In the code: backend/src/import/qif-transfer-pairing.ts (pairFileTransfers), backend/src/import/import-transfer-dedupe.ts (settleSplitLeg, placeholderOfLine), backend/src/transactions/transfer-leg-dates.ts, backend/test/integration/import-qif-transfer-dates.integration.spec.ts.
