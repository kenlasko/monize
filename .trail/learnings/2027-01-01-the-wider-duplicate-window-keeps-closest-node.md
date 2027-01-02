---
title: "The wider duplicate window keeps closest-date pairing, and the scheduled match stays at three days for a recorded transfer"
author: Node
date: 2027-01-01
branch: claude/issue-3490
cost: { minutes: 21, tokens: 250658 }
id: l-6f7c18f1
scope: repo
status: active
src: agent
touches:
  - backend/src/import-preview/possible-duplicates.ts
  - backend/src/import/scheduled-match-rows.ts
  - docs/specs/import-duplicate-review.md
---

## Decided
- Issue #3490: a possible duplicate may be 10 days away, 14 for money coming in on a credit card. The maintainer also asked that the closest date still wins, so the greedy ranking was not changed.
- The check for "this transfer or loan payment is already recorded", used before matching a file row to a scheduled transaction, stays at 3 days. Under half a week means a weekly or fortnightly transfer is not taken for the previous one, which would leave its schedule due and later book it twice.
- The Possible duplicates step of a file import says in words that a row left on Keep mine is not imported.

## Tried and ruled out
- Using the wider window for the recorded-transfer check: a weekly transfer takes last week's entry, and on a card a fortnightly payment does too.
- Capping it at 6 days: a weekly transfer booked late one week and on time the next is 6 days from the previous one.
- Pairing as many rows as possible (the rule approved for QIF transfer sides): it would pair a weekly series that is 4 or more days behind every week, but contradicts "closest date wins". Ask the maintainer before switching.

## Watch out
- A weekly series that is 4 days or more behind in every week still leaves one entry unpaired. A test pins this as the stated limit.
- Widening only adds pairs: closest-first takes every near pair before a far one, so pairs the old window made are unchanged.

In the code: duplicateWindowDays in backend/src/import-preview/possible-duplicates.ts; RECORDED_TRANSFER_WINDOW_DAYS in backend/src/import/scheduled-match-rows.ts; docs/specs/import-duplicate-review.md section 2.
