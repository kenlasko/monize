---
title: "Stored exchange display names (Jakarta, Tel Aviv) in code-keyed lookups"
author: Node
date: 2026-12-05
branch: claude/issue-2798
cost: { minutes: 6, tokens: 75550 }
touches:
  - docs/backend/securities-and-providers.md
  - frontend/src/lib/exchange-aliases.test.ts
  - frontend/src/lib/exchange-aliases.ts
  - frontend/src/lib/geographic-allocation.test.ts
  - frontend/src/lib/geographic-allocation.ts
  - backend/src/securities/exchange-table.spec.ts
  - backend/src/securities/sector-weighting.service.spec.ts
  - backend/src/securities/sector-weighting.service.ts
  - backend/src/securities/security-enums.ts
---

## Decided
- Resolve aliases on read, no data migration: canonicalExchangeCode/countryForExchange in backend security-enums.ts; frontend placeExchange over lib/exchange-aliases.ts (mirror of table aliases, drift test parses the backend table).
- Frontend EXCHANGE_TO_REGION is hand-written with legacy short codes; a test now requires every canonical code with a country to be placed.

## Tried and ruled out
- No code in the tree matches MARKET_INDEXES[].exchanges against a security's stored exchange, so the benchmark-suggestion part had nothing to fix.
- Stored-row currency audit needs real data; not done.

## Watch out
- Fresh worktree has no node_modules: npm ci --ignore-scripts per layer; frontend tsc needs NODE_OPTIONS=--max-old-space-size=4096.
