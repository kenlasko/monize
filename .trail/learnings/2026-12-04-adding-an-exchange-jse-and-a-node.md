---
title: Adding an exchange (JSE) and a minor quote unit (ZAc) to the price providers
author: Node
date: 2026-12-04
branch: claude/issue-2745
cost: { minutes: 17, tokens: 169123 }
touches:
  - backend/src/common/gbx-currency.util.spec.ts
  - backend/src/common/gbx-currency.util.ts
  - backend/src/common/minor-unit-currency.util.spec.ts
  - backend/src/common/minor-unit-currency.util.ts
  - backend/src/import/import-entity-creator.service.spec.ts
  - backend/src/import/import-entity-creator.service.ts
  - backend/src/securities/lse-finance.service.ts
  - backend/src/securities/msn-finance.service.spec.ts
  - backend/src/securities/msn-finance.service.ts
  - backend/src/securities/providers/quote-currency.util.spec.ts
---

## Decided
- Minor quote units (GBX/GBp, ZAc, ILA) live in one table in `backend/src/common/minor-unit-currency.util.ts`; Yahoo, MSN, LSE and `normalizeQuoteCurrency` all read it. A provider's reported currency becomes `majorQuoteCurrency(code)`, never a hard-coded "GBP".
- JSE was added to the provider maps only (Yahoo suffix/reverse/matcher/currency, MSN MIC/currency, import currency maps), not to the canonical `SECURITY_EXCHANGES` picker list. The exchange combobox accepts free text.

## Tried and ruled out
- Adding "JSE" to `SECURITY_EXCHANGES` / `EXCHANGE_OPTIONS`: `market-indexes.spec.ts` requires every canonical exchange to have a benchmark index (or be CRYPTO), which means a new region, a new index and its frontend catalog in every locale. Separate decision.

## Watch out
- With a generic minor-unit check, any `gbx ? "GBP" : currency` left behind maps ZAc to GBP. Grep for the literal "GBP" next to the conversion when touching providers.
- `frontend/src/app/import/import-utils.test.ts` used 'JSE' as its example of an unknown exchange.
