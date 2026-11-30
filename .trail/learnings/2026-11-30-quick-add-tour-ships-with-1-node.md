---
title: "Quick Add tour ships with 1.23, not 1.22"
author: Node
date: 2026-11-30
branch: claude/issue-2631
cost: { minutes: 6, tokens: 21033 }
touches:
  - frontend/src/lib/tours/definitions/quick-add.ts
---

## Decided
- `QUICK_ADD_MINOR` is '1.23'. 1.22.0 was released (with Quick Add, without this tour) while the tour's PR was open, so the What's New offer belongs to the next minor line. This supersedes the '1.22' in the Nov 30 Quick Add tour learning.

## Watch out
- A tour's `version` is the minor line it first ships in, not the line its feature arrived in. Check `docs/release-notes/` after merging main: if that minor has been tagged since the branch was cut, bump the constant.
- The merge with main also moved the deleted-transactions link into the Action History panel (`openActionHistory` step flag). `TourStep` now has both `openActionHistory` and `disableQuickAddFullForm`.
