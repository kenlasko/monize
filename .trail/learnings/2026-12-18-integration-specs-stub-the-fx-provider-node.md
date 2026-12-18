---
title: Integration specs stub the FX provider chain instead of reaching a live rate provider
author: Node
date: 2026-12-18
branch: claude/issue-3128
cost: { minutes: 9, tokens: 74953 }
id: l-bdcccd76
scope: repo
status: active
src: agent
touches:
  - backend/test/helpers/fx-provider-stub.ts
  - backend/test/integration/investment-category-account-breakdown.integration.spec.ts
  - backend/test/integration/investment-category-postings.integration.spec.ts
---

## Decided
Issue #3128: the investment category integration specs replace FxProviderChain's network methods with a stub (test/helpers/fx-provider-stub.ts, stubFxProviders(module, series)). The stub answers dailySeries from a fixed list of observations and reads as an outage for any other pair.

## Tried and ruled out
A stub that answers nothing for every pair: the cross-currency REINVEST case then throws "Could not determine an exchange rate for USD -> CAD" (errors.securities.exchangeRateUnavailable). It had only passed before because a live provider answered; the write needs some rate even though the postings stay in the security's currency.

## Watch out
A stubbed answer is persisted into exchange_rates like a real one, so a spec using a series should truncate exchange_rates in its beforeEach.

In the code: backend/test/helpers/fx-provider-stub.ts; backend/test/integration/investment-category-postings.integration.spec.ts; ExchangeRateService.getRateForDate.
