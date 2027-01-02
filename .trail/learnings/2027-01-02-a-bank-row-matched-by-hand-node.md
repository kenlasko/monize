---
title: "A bank row matched by hand is checked against the register entry itself, and its bank date is sent along"
author: Node
date: 2027-01-02
branch: claude/issue-3496
cost: { minutes: 78, tokens: 818391 }
id: l-c75f5f24
scope: repo
status: active
src: agent
touches:
  - backend/test/integration/bank-sync-find-match.integration.spec.ts
  - backend/src/bank-sync/bank-sync-hand-picks.spec.ts
  - backend/src/bank-sync/bank-sync-hand-picks.ts
  - backend/src/bank-sync/bank-sync-selection.spec.ts
  - backend/src/bank-sync/bank-sync-writer.service.spec.ts
  - backend/src/bank-sync/bank-sync-writer.service.ts
  - backend/src/bank-sync/bank-sync.controller.spec.ts
  - backend/src/bank-sync/dto/sync-bank-sync-account.dto.ts
  - docs/specs/import-duplicate-review.md
  - frontend/src/components/settings/bank-sync/BankSyncFindMatch.test.tsx
---

## Decided
Issue #3496: a person can match a bank row to any entry of the account. The preview's fingerprint covers only the pairs the matcher found, so the confirmation names the entry, a version of it and the bank's date as shown, and the write checks all three with the entry row-locked before the first write. One match that does not stand refuses the whole write.

An entry picked for one row that the matcher had paired with another sets that other row free to wait. It is never imported as new, and the rest is not paired again around the pick.

Only Merge and Keep are offered. An entry booked in Shared expenses can only be kept: a database trigger refuses the date and reference a merge writes, and the refusal reads like "the bank's data changed" in the dialog.

In the code: backend/src/bank-sync/bank-sync-hand-picks.ts, docs/specs/import-duplicate-review.md section 4a.

## Tried and ruled out
Trusting the fingerprint for the bank's date. It holds keys and amounts, and a SimpleFIN key has no date, so a merge could move the entry to a day nobody was shown.

Turning a refused match back into the row's former choice. A new row's former choice is "import", so the row would be imported in place of the match.

## Watch out
Merge on a pair the matcher found has the same Shared expenses problem. It was there before and is not fixed here.

Two open dialogs both react to Escape when focus has fallen to the document. A control that disappears when it is pressed has to hand its focus on first.
