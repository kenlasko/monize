---
title: "JSE is a canonical exchange after all: the benchmark, region and MCP budget it took"
author: Node
date: 2026-12-04
branch: claude/issue-2745
cost: { minutes: 11, tokens: 90821 }
touches:
  - backend/src/common/quote-minor-unit.util.spec.ts
  - backend/src/common/quote-minor-unit.util.ts
  - backend/src/securities/lse-finance.service.ts
  - backend/src/securities/msn-finance.service.spec.ts
  - backend/src/securities/msn-finance.service.ts
  - backend/src/securities/providers/quote-currency.util.ts
  - backend/src/securities/yahoo-finance.service.ts
  - docs/backend/securities-and-providers.md
  - docs/system-invariants.md
  - backend/src/mcp/tools/investments.tool.ts
---

## Decided
- Supersedes the earlier JSE learning's "ruled out": JSE is now in `SECURITY_EXCHANGES` (backend/src/securities/security-enums.ts) and `EXCHANGE_OPTIONS` (frontend/src/lib/constants.ts), because Preferred Exchanges and the AI/MCP `create_security` tools accept only that list; leaving it out made the Yahoo JSE matcher unreachable and an assistant-created security unpriceable.
- Its benchmark is `JSE_TOP_40` (Yahoo `^J200.JO`, quoted in ZAR, not ZAc) in backend/src/securities/market-indexes.ts, under a new `AFRICA_MIDDLE_EAST` region, named after the "Africa & Middle East" group frontend/src/lib/geographic-allocation.ts already used for JSE/TASE. The region union is in market-indexes.ts, frontend/src/types/investment.ts and `INDEX_REGIONS` in frontend/src/hooks/useMarketIndexPicker.ts; labels in `reports.json` `securityPerformance.indexRegions` and `marketIndexes.json` for every locale.
- The minor-unit table is backend/src/common/quote-minor-unit.util.ts (renamed from minor-unit-currency.util.ts to stay apart from currency-minor-unit.util.ts). Readers: yahoo-finance.service.ts, msn-finance.service.ts, lse-finance.service.ts, providers/quote-currency.util.ts; comments in providers/quote-provider.interface.ts and security-price.service.ts; docs/backend/securities-and-providers.md and docs/system-invariants.md (INV-PRICE-001, the GBX/ZAC/ILA known gap).

## Tried and ruled out
- Raising the `manage_securities` cap in backend/src/mcp/tools-list-budget.spec.ts for the enum's extra 6 bytes: a cap rises only as a reviewed decision. A redundant word in the tool description ("filters by active state" -> "by state") paid for it.
- Editing docs/release-notes/ for affected users: those are shipped records, so the guidance went in the PR body.

## Watch out
- Every new canonical exchange needs a benchmark (market-indexes.spec.ts) and grows the MCP tools/list payload; check both before adding one. TASE (.TA, ILA quotes, `^TA125.TA` in ILS) is the obvious next one and would fit the same region.
