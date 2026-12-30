---
title: "An investment export showing the wrong currency means the security is stored in that currency, not that the export mislabels it"
author: Node
date: 2026-12-30
branch: claude/issue-3424
cost: { minutes: 1, tokens: 1530 }
id: l-88378dab
scope: repo
status: active
src: agent
touches:
  - backend/src/import/mny/writers/write-investments.ts
  - frontend/src/lib/investment-row-currency.ts
---

## Decided
The investment history export labels price and total with the security's own currency, which is right. For issue #3424 the cause is upstream: a Money import matches a security the user already has by symbol without comparing currencies, so BRL figures land on a USD security with no warning, and the export then reads USD. Importing the regression sample into an empty profile stores BRL; with the same symbols already held in USD it gives the reporter's exact figures. That the reporter's profile was in this state is inferred from that match.

In the code: `writeSecurities` in backend/src/import/mny/writers/write-investments.ts (shared with KMyMoney); `investmentRowCurrencies`; `rowPriceCurrency` in frontend/src/lib/investment-row-currency.ts.

## Tried and ruled out
- Changing the export's labels or converting its amounts: the labels are correct whenever the security's currency is.

## Watch out
- The cash row's payee text keeps the file's currency from import time, so it can disagree with the security later.
- A QIF import creates missing securities in the account's currency, one way a USD copy can already exist.
- The file's price history is saved on the matched security too, so it would be in the wrong currency as well (read from the code, not tested).
