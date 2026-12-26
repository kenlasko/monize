---
title: "When writing release notes, a PR description that says a defect is not fixed may be out of date, so read the branch's later commits too"
author: Ken
date: 2026-12-26
branch: docs/release-notes-1.24.2
cost: { minutes: 1, tokens: 1991 }
id: l-f539aea2
scope: repo
status: active
src: agent
touches:
  - docs/release-notes/1.24.2.md
  - docs/release-notes/README.md
---

## Decided
For the 1.24.2 notes, each "not fixed here" or "existing defect" line in a PR description was checked against the commits merged since the last tag before deciding whether to list the fix. Two of them had in fact been fixed by later commits on the same branch, so the notes list them under Fixes.

## Tried and ruled out
Taking the PR description as the final state. It is often written before the last review fixes, and nobody updates it afterwards. #3255 says an amount-only edit is still dropped without asking, and #3273 says a status click still drops the delivery badge. Both shipped fixed.

## Watch out
The user guide was right in the first case where the PR description was wrong, so a disagreement between the two is a sign to read the commits.

In the code:
- The notes: `docs/release-notes/1.24.2.md`, listed in `docs/release-notes/README.md`
- Commit list: `git log --no-merges --format='%h %s' v<prev>..origin/main`, leaving out docs, test, ci and chore subjects
- The two fixes: 6ed0cb9975 (amount-only edit) and ba5a166f19 (delivery badge)
