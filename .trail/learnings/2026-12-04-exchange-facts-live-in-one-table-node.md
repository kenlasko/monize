---
title: Exchange facts live in one table; import codes are kept apart from provider aliases
author: Node
date: 2026-12-04
branch: claude/issue-2781
cost: { minutes: 22, tokens: 171978 }
touches:
  - backend/src/securities/exchange-maps.ts
  - backend/src/securities/exchange-table.spec.ts
  - backend/src/securities/exchange-table.ts
  - backend/src/securities/msn-finance.service.ts
  - docs/backend/securities-and-providers.md
  - frontend/src/app/import/import-utils.ts
  - backend/src/import/import-entity-creator.service.ts
  - backend/src/securities/security-enums.ts
  - backend/src/securities/yahoo-finance.service.ts
  - frontend/src/lib/constants.test.ts
---

## Decided
- backend/src/securities/exchange-table.ts holds one row per canonical exchange (code, country, currency, aliases, importCodes, yahoo {suffix, displays}, msnMic). exchange-maps.ts derives the Yahoo, MSN and import lookups; security-enums.ts derives SECURITY_EXCHANGES (literal tuple via a mapped type, so z.enum still types) and EXCHANGE_TO_COUNTRY. Adding an exchange = one row + frontend EXCHANGE_OPTIONS + frontend import EXCHANGE_CURRENCY_MAP (+ optional benchmark).
- frontend constants.test.ts now regex-reads `code: "..."` inside `const ROWS = [...] as const` in exchange-table.ts; renaming ROWS breaks it.
- `aliases` feed Yahoo and MSN only; `importCodes` (LON, FRA, EPA, TYO, HKG, JNB, NYSEARCA, TSXV) feed only the import currency map, which is identical to the old hand-kept one.

## Tried and ruled out
- One alias list for every map: the import's exchange currency overrides the user's mapped currency, so TSE (Toronto alias, Tokyo in files) would have turned a JPY holding into CAD; and FRA/EPA would have reached Yahoo's suffix map.

## Watch out
- Yahoo's listing currency is keyed by exact-case code (Frankfurt/Paris/Tokyo) and excludes US venues (suffix ""), so a dotted US symbol still gets null.
- mapMsnExchangeToMonize returns the upper-cased first key (FRANKFURT, not Frankfurt): pre-existing, kept for the pure refactor.
- tsc over the backend needs NODE_OPTIONS=--max-old-space-size=4096.
