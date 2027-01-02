---
title: The wider duplicate window keeps closest-date pairing; a nearer due bill beats a pair only when the entry is over three days off
author: Node
date: 2027-01-01
branch: claude/issue-3490
cost: { minutes: 2, tokens: 7198 }
id: l-190ea5c1
scope: repo
status: active
replaces: l-6f7c18f1
src: agent
touches:
  - backend/src/import-preview/possible-duplicates.ts
  - backend/src/import/scheduled-match-rows.ts
  - docs/specs/import-duplicate-review.md
  - docs/specs/import-scheduled-match.md
  - backend/src/import/import-duplicates.ts
---

## Decided
- A possible duplicate may be 10 days away, 14 for money into a credit card, and the closest date still wins (issue #3490).
- A transfer or loan payment counts as already recorded only within 3 days, so a weekly or fortnightly one is not taken for the previous one.
- Between a register entry and a matching due occurrence the closer date wins (maintainer's choice), but only for entries more than 3 days off, so a payment typed in shortly before its due date is not posted again by default.
When a file is compared with the account, a row outside the comparison (a transfer, a loan payment, a split's total) takes the register entries it stands for before any other row is paired. Otherwise one entry absorbs two rows: the transfer is skipped as already recorded and an unrelated purchase of the same amount is skipped as its duplicate, so real money is not imported by default.

## Tried and ruled out
- The wider window, or 6 days, for the recorded-transfer check: a weekly transfer takes last week's entry.
- Letting the nearer bill win for every pair: an entry 2 days early would be posted twice.
- Pairing as many rows as possible: contradicts "closest date wins".
Excluding those rows from the comparison while their entries stay open to pairing: it lets an unrelated row of the same amount take the entry, and a wide date window makes round amounts collide often.

## Watch out
- A weekly series 4 or more days behind every week still leaves one entry unpaired.

In the code: duplicateWindowDays in backend/src/import-preview/possible-duplicates.ts; OWN_ENTRY_WINDOW_DAYS and closerThanDays in backend/src/import/scheduled-match-rows.ts; docs/specs/import-duplicate-review.md section 2, docs/specs/import-scheduled-match.md section 3.
"Already recorded" has three shapes in the import's own check: a linked leg, a split-linked leg, and one row for the total of several split lines. A claim that covers only one-to-one legs misses the total.

In the code: `pairFileRows` (backend/src/import/import-duplicates.ts), mirroring `isDuplicateTransfer` and `isQuickenMergedSplitTransfer`.
