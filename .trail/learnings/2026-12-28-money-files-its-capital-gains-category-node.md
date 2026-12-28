---
title: "Money files its Capital Gains category on closing trades under one fixed id, so a default can be told from a real category"
author: Node
date: 2026-12-28
branch: claude/issue-3353
cost: { minutes: 1, tokens: 1557 }
id: l-bcec69de
scope: repo
status: active
src: agent
touches:
  - backend/src/import/mny/map/map-investments.ts
  - docs/specs/investment-charges.md
---

## Decided
- Recognise Money's Capital Gains category by its id, 135, not its name: the id is the same in the Spanish Money 99, German Money 2000 and English Money Plus samples. That it is Money's own default is inferred from its being on the ordinary sales, short covers and option closes there; Money's documentation was not checked.
- An Interest category on a CD redemption is not such a default, because Money puts it on the trade row and again on the interest leg of the payout split: it describes real income.

In the code: `investmentCategoryNotHeld` is raised in `backend/src/import/mny/map/map-investments.ts` (`mapOne`). In `sample-moneyplus-regression.mny` the closing trades have `hcat` 135 and the redemptions CD-08 and CD-09 have 134.

## Tried and ruled out
- Recognising Interest by a fixed id: the German Money 2000 sample uses 256 (Zins), not 134.

## Watch out
- A bond sale can carry accrued interest and still be filed under Capital Gains (BND-02), so accrued interest alone does not mean the row's category is an interest one.
- `docs/specs/investment-charges.md` section 16 puts an income category for accrued interest out of scope, so keeping one is a maintainer decision (issue #3353).
- The category postings query treats the interest companion as a row with no cash, so a category on it would post in the security's currency and not at the redemption's own rate.
