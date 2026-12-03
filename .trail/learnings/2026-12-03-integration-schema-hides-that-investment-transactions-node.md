---
title: Integration schema hides that investment_transactions.action is an enum
author: Node
date: 2026-12-03
branch: claude/issue-2724
cost: { minutes: 6, tokens: 34674 }
touches:
  - frontend/src/components/investments/RegisterSearchField.test.tsx
  - backend/src/securities/investment-transactions.controller.spec.ts
  - backend/src/securities/investment-transactions.controller.ts
  - website/docs/investments.html
  - website/docs/investments.md
  - website/docs/search-index.json
  - backend/src/transactions/investment-search.spec.ts
  - backend/src/transactions/transaction-search.util.ts
  - backend/test/integration/investment-register-search.integration.spec.ts
  - docs/specs/advanced-search.md
---

## Decided
- The investment register search reads `investment_transactions.action` as `action::text` (and `replace(action::text, '_', ' ')` so `action:"capital gain"` matches `CAPITAL_GAIN`). In production the column is the PostgreSQL enum `investment_action`, which has no `ILIKE` and no `btrim`.
- `investment-register-search.integration.spec.ts` converts the column to that enum in `beforeAll`, with the values read from `database/schema.sql`, so the spec fails without the cast.

## Tried and ruled out
- Trusting the integration harness to catch it: the harness builds its schema from the entities (`synchronize: true`), and the entity declares `action` as `varchar(50)`, so an uncast `ILIKE` passed there and failed only in production.

## Watch out
- Any new text match (`ILIKE`, `btrim`, `LIKE`) on an enum column needs `::text`. Grep `database/schema.sql` for the column's real type, not the entity's.
- `securityIds` on `GET /investment-transactions` goes through `parseUuids` and is capped at 200 (`MAX_REGISTER_SECURITY_IDS`).
