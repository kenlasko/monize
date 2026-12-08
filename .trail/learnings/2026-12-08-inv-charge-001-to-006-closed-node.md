---
title: "INV-CHARGE-001 to 006 closed in one PR (issue 2916): importer resolver, commit-check migration, disclosures"
author: Node
date: 2026-12-08
branch: claude/issue-2916
cost: { minutes: 92, tokens: 479044 }
touches:
  - backend/src/backup/restore-legacy-normalizations.spec.ts
  - backend/src/backup/restore-legacy-normalizations.ts
  - backend/src/common/db/required-db-functions.ts
  - backend/src/import/mny/writers/write-investments.ts
  - backend/src/securities/imported-charges.spec.ts
  - backend/src/securities/investment-charges.util.ts
  - backend/test/helpers/rls-setup.ts
  - backend/test/integration/investment-commission-check-migration.integration.spec.ts
  - database/migrations/20261208033446_investment_commission_check_triggers.sql
  - database/schema.sql
---

## Decided
- Ken on #2916: all six INV-CHARGE items in one PR, not one per concern.
- Importers: one pure resolver, `resolveImportedCharges` (securities/investment-charges.util.ts), called by the QIF/CSV processor and the Money/KMyMoney writer; `writeImportedChargeLines` writes its `lines`. A commission on a no-line action is kept (spec 11.2) and owns none. A distribution with no stated amount whose charges exceed the derived gross: QIF/CSV refuse the row (assertChargesWithinGross inside the row's savepoint), Money skips it with warning code `chargesExceedGross` (frontend `import.mnyWarnings.chargesExceedGross`).
- `investment-writers.guard.spec.ts` lists every file that inserts/saves an investment row with the functions it must call.
- Commit-check migration 20261208033446 (contract-after 1.22.0, same pattern as 20261127205950): settlement is the SQL function `settle_investment_charge_lines(uuid)`, also run by a restore normalization whose evidence is the artifact's own rows (`holdsUnsettledCharges`). Commission is the fact; lines are brought to it.
- Disclosures: `TradingChargesNote` / `InvestmentGainNote` (frontend/src/components/reports/TradingChargesNote.tsx); the category note's key moved to `common.tradingCharges.categoryNote` with each locale's existing translation.

## Tried and ruled out
- A `NOT EXISTS` guard on an INSERT beside a DELETE in one data-modifying CTE: both see the same snapshot, so the guard sees the rows being deleted. Delete all but the first line, then resize, instead.
- Hand-scaling money with `Math.round(x * 1e8)` in a backup check: money-units.guard.spec.ts refuses it; use `moneyUnits(x, MONEY_SCALE)`.

## Watch out
- `test/helpers/rls-setup.ts` applies every migration that defines a SQL function to every integration suite, so the new migration (and its triggers) runs in each suite's database.
- migration-path.integration.spec.ts asserted the #2656 migration left no triggers; with the later migration the replayed path ends with them, so a previous-release write there must remove them first.
- restore-legacy-normalizations.spec.ts pins the registry's tail order and the number of normalizations an old artifact runs; a new entry changes both.
- A cross-currency REINVEST create fetches a live rate when none is stored; a "no rate" PG case deletes exchange_rates after the write.
