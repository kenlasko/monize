---
title: Every listed exchange needs a Yahoo suffix in four maps; a spec now walks SECURITY_EXCHANGES
author: Node
date: 2026-12-04
branch: claude/issue-2750
cost: { minutes: 10, tokens: 126249 }
touches:
  - backend/src/securities/msn-finance.service.spec.ts
  - backend/src/securities/msn-finance.service.ts
  - backend/src/securities/yahoo-finance.service.spec.ts
  - backend/src/securities/yahoo-finance.service.ts
---

## Decided
- A canonical exchange (SECURITY_EXCHANGES) is priced from its own listing only if yahoo-finance.service.ts has it in four places: `getYahooSymbol` (code, Yahoo display name such as SES/KSE that older lookups stored, long names), `extractExchangeFromSymbol` (suffix -> canonical code), `getCurrencyFromExchange` (keyed by that code, case-sensitive) and `matchesExchange`. MSN needs `EXCHANGE_TO_MSN` (canonical code before its long name: `mapMsnExchangeToMonize` takes the first key), `currencyFromExchange` and `countryToCurrency`.
- yahoo-finance.service.spec.ts now iterates SECURITY_EXCHANGES (minus US venues and CRYPTO) and fails on any of the four Yahoo maps missing, so the next exchange added (TASE?) is caught there.
- BSE/NSE share tickers (.BO/.NS): only the exchange picks the suffix.

## Tried and ruled out
- Changing the import currency maps: both layers already had every listed code.

## Watch out
- KRX maps to .KS (KOSPI); a KOSDAQ listing is .KQ and is not covered.
- The `fetchHistorical ... midnight` Yahoo test fails outside TZ=UTC; run the spec with TZ=UTC.
