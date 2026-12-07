---
title: "INV-PRICE-001: transaction-derived prices only from rows in the security's currency"
author: Ken
date: 2026-12-06
branch: fix/inv-price-001-transaction-price-currency-guard
cost: { minutes: 1, tokens: 22375 }
id: l-d3077262
scope: repo
status: active
src: agent
touches:
  - backend/src/securities/trade-price-currency.util.ts
  - backend/src/securities/security-price.service.ts
  - backend/src/net-worth/net-worth.service.ts
---

decided: upsertTransactionPrice, backfillTransactionPrices and NetWorthService.loadTxPriceSeries (the valuation fallback that mirrors them) filter rows with tradePriceInSecurityCurrencySql (backend/src/securities/trade-price-currency.util.ts): own exchange_rate > 0 and <> 1, OR the settlement currency (linked cash row, split parent for an embedded line; with neither, what resolveSettlementCurrencyPair uses: funding account, else a brokerage's linked cash account, else the own account) equals the security's. backfillTransactionPrices also deletes a transaction-sourced row on a day that has trades but none qualifying. The price is used as stored, NOT multiplied by the rate: every writer (API, mny mapInvestments, kmy) already stores investment_transactions.price in the security's currency and exchange_rate is security -> settlement currency for the cash leg; converting again would double-convert.
ruled out: comparing the investment row's own account currency (the brief's literal wording). It drops API trades in a CAD brokerage that settle from a USD funding account at rate 1, whose price is correctly USD. The settlement-currency derivation matches investment-category-postings.ts.
watch out: an mny trade left unconverted (crossCurrencyTradeUnconverted) and then paired with a funding row in a third currency by applyInvestmentCashSources gets a non-1 ratio as its rate and still passes; nothing on the row records the price's currency. The reverse error is accepted: QIF/OFX rows the importer could not rate (no cash posted, rate 1) and QIF reinvestments (cash-free, never rated) hold the price in the security's currency at rate 1 and are excluded, indistinguishable from Money's unconverted rows. The API never stores a cross-currency 1 (it rates every action, REINVEST included, and refuses without one) except an explicit 1.
