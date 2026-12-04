---
title: "Issue #2791: MSN exchange mapping returned upper-cased key instead of canonical code"
author: Node
date: 2026-12-04
branch: claude/issue-2791
cost: { minutes: 5, tokens: 51898 }
touches:
  - backend/src/securities/msn-finance.service.spec.ts
  - backend/src/securities/msn-finance.service.ts
---

## Decided
mapMsnExchangeToMonize now resolves the matched EXCHANGE_TO_MSN key through a case-insensitive map built from SECURITY_EXCHANGES (canonicalExchangeCode), so XFRA/XPAR/XTKS come back as Frankfurt/Paris/Tokyo and hit EXCHANGE_TO_COUNTRY. Regression test in msn-finance.service.spec.ts.

## Tried and ruled out
Renaming the EXCHANGE_TO_MSN keys to canonical case: preferredExchangePriority, marketOrderFor and currencyFromExchange all match on upper-cased keys, so that would ripple.

## Watch out
The worktree has no node_modules: run `npm ci --ignore-scripts` in backend/ first. eslint runs out of heap at the default limit; use NODE_OPTIONS=--max-old-space-size=4096.
