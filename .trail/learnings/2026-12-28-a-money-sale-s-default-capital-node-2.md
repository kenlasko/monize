---
title: "A Money sale's default Capital Gains category is explained, and a redemption's interest category goes to its interest or is reported"
author: Node
date: 2026-12-28
branch: claude/issue-3353
cost: { minutes: 4, tokens: 23058 }
id: l-60da00ea
scope: repo
status: active
replaces: l-2b8d5071
src: agent
touches:
  - backend/src/import/mny/map/investment-cash.ts
  - backend/src/import/mny/map/map-investments.ts
  - backend/src/import/mny/map/trade-cash-legs.spec.ts
  - backend/src/import/mny/map/trade-category.spec.ts
  - backend/src/import/mny/map/trade-category.ts
  - backend/src/import/mny/mny-inspect.ts
  - backend/src/import/mny/mny-parser.service.ts
  - docs/specs/investment-charges.md
---

## Decided
- Ken approved both on issue #3353: the default gains rows get their own import note with nothing to correct, and a Money import keeps a redemption's interest category on its accrued interest. A category picker for that interest and the same gap in the KMyMoney import were left for separate issues.
- Money's seeded investment categories are recognised by id, never by name, because the ids are the same in every sample file whatever its language or version.
- Only a category known to be the interest's moves there. Moving any category on the row would count a sale's category as interest income.
- The interest posts to category reports as the redemption, because the interest row owns no cash row.

In the code: `placeTradeCategory` in `backend/src/import/mny/map/trade-category.ts` (134 Interest, 135 Capital Gains, 136 Tax-Exempt Interest); `reconcileEmbeddedAccruedInterest`; `investmentCategoryPostingsSql`.

## Tried and ruled out
- Predicting in the investment mapper whether a split payout will be folded into one cash row: the banking mapper's test is stricter (a cross-currency payout stays split), so a category could vanish with no warning. The check runs on the result.

## Watch out
- That 135 is Money's default is inferred from the samples; Money's documentation was not checked.
- The interest row has no Money row of its own, so anything the cash side decides for the redemption (void, exchange rate) must be copied to it.
