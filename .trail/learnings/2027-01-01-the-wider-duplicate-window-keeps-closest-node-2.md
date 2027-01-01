---
title: The wider duplicate window keeps closest-date pairing; a nearer due bill beats a pair only when the entry is over three days off
author: Node
date: 2027-01-01
branch: claude/issue-3490
cost: { minutes: 1, tokens: 5414 }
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
---

## Decided
- A possible duplicate may be 10 days away, 14 for money into a credit card, and the closest date still wins (issue #3490).
- A transfer or loan payment counts as already recorded only within 3 days, so a weekly or fortnightly one is not taken for the previous one.
- Between a register entry and a matching due occurrence the closer date wins (maintainer's choice), but only for entries more than 3 days off, so a payment typed in shortly before its due date is not posted again by default.

## Tried and ruled out
- The wider window, or 6 days, for the recorded-transfer check: a weekly transfer takes last week's entry.
- Letting the nearer bill win for every pair: an entry 2 days early would be posted twice.
- Pairing as many rows as possible: contradicts "closest date wins".

## Watch out
- A weekly series 4 or more days behind every week still leaves one entry unpaired.

In the code: duplicateWindowDays in backend/src/import-preview/possible-duplicates.ts; OWN_ENTRY_WINDOW_DAYS and closerThanDays in backend/src/import/scheduled-match-rows.ts; docs/specs/import-duplicate-review.md section 2, docs/specs/import-scheduled-match.md section 3.
