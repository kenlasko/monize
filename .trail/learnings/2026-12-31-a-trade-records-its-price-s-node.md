---
title: "A trade records its price's currency only when its security's currency changes, not when it is entered"
author: Node
date: 2026-12-31
branch: claude/issue-3465
cost: { minutes: 42, tokens: 385151 }
id: l-e7b4f242
scope: repo
status: active
src: agent
touches:
  - backend/src/action-history/action-history.service.ts
  - backend/src/bonds/embedded-series-carry.spec.ts
  - backend/src/bonds/embedded-series-carry.ts
  - backend/src/common/db/locks.ts
  - backend/src/securities/investment-row-lock.util.spec.ts
  - backend/src/securities/investment-row-lock.util.ts
  - backend/src/securities/investment-transactions.service.ts
  - backend/src/securities/securities.service.ts
  - backend/src/securities/trade-price-currency.util.spec.ts
  - backend/src/securities/trade-price-currency.util.ts
---

## Decided
Issue #3465: a trade with its own exchange rate was read in the security's new currency after that currency changed. The write that changes the currency (edit, undo, redo) stores the old one on the trades priced in it. Every other trade has none and is read as before. That one place covers trades from before the column, restored backups and every importer, with no backfill.

In the code: `recordTradePriceCurrency` in backend/src/securities/trade-price-currency.util.ts, column `investment_transactions.recorded_price_currency`, INV-PRICE-001.

## Tried and ruled out
- Writing the currency on every trade as it is entered: a dozen writers, and older trades and restored backups would still have none.
- Dropping the recorded currency when an edit states another rate: the trade form asks for a new rate by itself once the security's currency has changed, so saving a description erased it.
- Recording only trades with their own rate: a later edit can give a trade at rate 1 a rate, which then vouches for the old price.
- A foreign key to currencies: the code is only compared, and must not block or follow a currency's deletion.

## Watch out
- A change that corrects a wrong currency looks the same as a real one, so those trades' prices stay out of the price history. Saving the same price again does not bring them back: save a different price and then the right one, or delete the trade and record it again.
- Take the holdings locks before the security's row lock, or a trade being edited deadlocks with the change.
- A split's lines are deleted and written again on every save; the recorded currency is carried over by price.
