---
title: "The Money import's holdings check cannot catch a skipped row on a security Money keeps no tax lots for"
author: Node
date: 2026-12-27
branch: claude/issue-3349
cost: { minutes: 1, tokens: 1167 }
id: l-1f9846e2
scope: repo
status: active
src: agent
touches:
  - backend/src/import/mny/map/check-holdings.ts
  - backend/src/import/mny/model/mny-actions.ts
  - backend/src/import/mny/mny-regression-fixture.spec.ts
---

## Decided
Judge an import's share counts on the regression sample against Money's own report, not against the holdings check alone. For a security without tax lots the check falls back to the replay, so it compares the count with itself and always matches.

## Tried and ruled out
Trusting the check to reveal a skipped row: with the two mid-term gain codes turned back into unknown ones, the mutual fund, which has lots, was flagged 2.54 short; the Other security, which has none, still showed as matching while 2.77 short.
Guessing the missing shares from the skipped row: an unknown code does not say whether shares came in or went out.

## Watch out
A mismatch on a short position can be a false alarm. Four in the sample have open lots adding up to 0 and a negative replay, although their rows match Money's report.

In the code: crossCheckHoldings in backend/src/import/mny/map/check-holdings.ts (securitiesWithLots); act 25 and 28 in backend/src/import/mny/model/mny-actions.ts; figures in backend/src/import/mny/mny-regression-fixture.spec.ts.
