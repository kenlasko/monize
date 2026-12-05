---
title: "A security's currency is ensured for the user before the save (#2797)"
author: Node
date: 2026-12-05
branch: claude/issue-2797
cost: { minutes: 13, tokens: 87676 }
touches:
  - backend/src/import/import-entity-creator.service.spec.ts
  - backend/src/import/import-entity-creator.service.ts
  - backend/src/import/import.service.spec.ts
  - backend/src/securities/securities.service.spec.ts
  - backend/src/securities/securities.service.ts
  - backend/test/integration/import-balance-delta.integration.spec.ts
  - docs/backend/transactions-and-money.md
---

## Decided
- `ImportEntityCreatorService.createSecurities` and `SecuritiesService.create` (the REST, AI-action and MCP door) call `CurrenciesService.ensureCurrencyForUser` in the write's transaction, after `assertSecurityCurrencyIsFiatIn` and before the save; `update` does the same only when the currency moves.
- CurrenciesService is injected with `@Inject(forwardRef(() => CurrenciesService))`: CurrenciesModule and SecuritiesModule import each other.

## Tried and ruled out
- Changing the QIF auto-created security (import-investment-processor): it uses the account's currency, which the account FK already guarantees.
- Ensuring in the AI/MCP previews: they do not write; the commit goes through `create`.

## Watch out
- Ensure after the fiat check, so a refused CRYPTO code writes no preference row.
- Adding a constructor dependency to ImportEntityCreatorService breaks `new ImportEntityCreatorService()` in test/integration/import-balance-delta and the Nest module in import.service.spec (needs a CurrenciesService provider).
- `npm run typecheck` runs out of memory at the default heap; use NODE_OPTIONS=--max-old-space-size=4096.
