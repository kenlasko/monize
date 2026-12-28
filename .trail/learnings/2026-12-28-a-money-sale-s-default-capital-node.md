---
title: "A Money sale's default Capital Gains category is explained, not warned about, and a redemption's interest category goes to its interest"
author: Node
date: 2026-12-28
branch: claude/issue-3353
cost: { minutes: 23, tokens: 196444 }
id: l-2b8d5071
scope: repo
status: active
replaces: l-bcec69de
src: agent
touches:
  - backend/src/import/mny/map/investment-cash.spec.ts
  - backend/src/import/mny/map/investment-cash.ts
  - backend/src/import/mny/map/map-investments.ts
  - backend/src/import/mny/map/trade-category.spec.ts
  - backend/src/import/mny/map/trade-category.ts
  - docs/specs/investment-charges.md
  - docs/import-ms-money.md
  - docs/ms-money-data-model.md
  - docs/specs/redemption-accrued-interest.md
  - docs/system-invariants.md
---

## Decided
- Ken approved both on issue #3353: the default gains rows get their own import note with nothing to correct, and a Money import keeps a redemption's interest category on its accrued interest. A category picker for that interest and the same gap in the KMyMoney import were left for separate issues.
- Money's seeded investment categories are recognised by id, never by name, because the ids are the same in every sample file whatever its language or version.
- Only a category known to be the interest's moves to the interest: the interest line's own in a split payout, or Money's two seeded interest ones on the row. Moving any category on the row would count a sale's category as interest income.
- The interest posts to category reports as the redemption (its account, rate and id), because the interest row owns no cash row and would otherwise post in the security's currency.

In the code: `placeTradeCategory` in `backend/src/import/mny/map/trade-category.ts`; ids 134 Interest, 135 Capital Gains, 136 Tax-Exempt Interest; `investmentCategoryPostingsSql`.

## Tried and ruled out
- Recognising Interest by id alone: the German Money 2000 sample files it under a user's own 256 (Zins), so the interest line of the split is read first.
- Always using the row's Interest category on a split payout: when the split keeps its lines, the interest row is dropped and the category would vanish without a warning.

## Watch out
- That 135 is Money's default is inferred from it sitting on every ordinary closing trade in the samples; Money's documentation was not checked.
- A bond sale can carry accrued interest and still be filed under Capital Gains (BND-02): its interest stays uncategorized on purpose.
- The interest row has no Money row of its own, so anything the cash side decides for the redemption (void, exchange rate) must be copied to it.
