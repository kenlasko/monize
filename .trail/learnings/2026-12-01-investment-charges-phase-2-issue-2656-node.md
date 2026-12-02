---
title: "Investment charges phase 2 (issue 2656): what the schema and the write paths ran into"
author: Node
date: 2026-12-01
branch: claude/issue-2656
cost: { minutes: 116, tokens: 1037714 }
touches:
  - backend/src/import/import-investment-processor.service.spec.ts
  - backend/src/import/import-investment-processor.service.ts
  - backend/src/import/kmy/map/kmy-map-investments.activity.spec.ts
  - backend/src/import/kmy/map/kmy-trade-amounts.ts
  - backend/src/import/mny/map/map-investments.spec.ts
  - backend/src/import/mny/map/map-investments.ts
  - backend/src/securities/investment-charges.util.spec.ts
  - backend/src/securities/investment-charges.util.ts
  - backend/src/securities/investment-replay.util.ts
  - backend/src/securities/investment-transactions.service.ts
---

## Decided
- `investment_transactions.commission` is the sum of `investment_transaction_charges`, written only by `writeInvestmentCharges` (backend/src/securities/investment-charge-lines.ts) from a `ChargePlan` that `resolveChargePlan` (investment-charges.util.ts) returns; the deferred constraint trigger `investment_commission_is_charge_sum` checks it at commit.
- The backfill of spec 11.2 to 11.4 is one SQL function, `backfill_investment_charge_lines(uuid)`: the migration calls it with NULL, and a restore of an older artifact calls it per user through `LEGACY_NORMALIZATIONS`.
- Charge figures are added and compared at eight places (`MONEY_SCALE`), not money's four: a stored commission can carry more places than a request can state.
- The strict trigger ships in the same release as the writers, as the spec says. A trigger that tolerated a row with no lines would still refuse an old pod's edit of any migrated row's commission, so tolerance does not make the previous release work.

## Tried and ruled out
- `WHEN (NEW.commission ...)` and `UPDATE OF commission` on the constraint trigger: a trigger definition that names a column makes PostgreSQL refuse a later `ALTER COLUMN ... TYPE`, and `20261106012628_money_scale_8.sql` replayed on schema.sql re-types `commission` (scripts/verify-schema.sh fails). The early exit lives in the function body.
- A TypeORM `@OneToMany charges` relation on the investment transaction: `save()` of a loaded row nullifies orphaned children and re-derives a foreign key from a loaded relation. The lines and the income category's name are plain properties stamped by `attachInvestmentCharges`; the relation that exists (`incomeCategoryRelation`) is never loaded.
- A line in backend/CLAUDE.md for the rule: the file is 8 bytes under its ceiling. The entry is in docs/backend/transactions-and-money.md and the guard spec holds it.

## Watch out
- The integration harness applies every migration that defines a function, so the commission trigger is live in every suite: a fixture that inserts an investment row with a commission by raw SQL must write its line in the same transaction, and `test/helpers/rls-catalog.ts` seeds a BUY with one line.
- A comment in `src/` that names a SQL function from schema.sql fails `required-db-functions.spec.ts` unless the function is registered; a new SECURITY DEFINER function must be added to the reviewed list in `src/currencies/currency-references.spec.ts`.
- A hidden form field still travels: the investment form and the split line show no commission on a distribution, and the server now takes it off the deposit. Both send or keep only what the row itself stored.
- `migration-path` and `email-receipts-schema` integration suites timed out in their teardown hook once each, in the first run after a long batch on this machine, and passed on every rerun; not reproduced in isolation.
- Unit coverage is the CI gate and integration tests do not count toward it: a helper that only talks to the database still needs a spec with doubles.
