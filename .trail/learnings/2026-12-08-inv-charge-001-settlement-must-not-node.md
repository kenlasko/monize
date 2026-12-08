---
title: INV-CHARGE-001 settlement must not run the full charge-line backfill (issue 2916 review)
author: Node
date: 2026-12-08
branch: claude/issue-2916
cost: { minutes: 6, tokens: 33037 }
touches:
  - backend/test/integration/investment-commission-check-migration.integration.spec.ts
  - database/migrations/20261208033446_investment_commission_check_triggers.sql
  - database/schema.sql
  - docs/system-invariants.md
---

## Decided
- `settle_investment_charge_lines` calls `backfill_investment_row_charge_lines` (the backfill's step 5a, split out in migration 20261208033446), never `backfill_investment_charge_lines`, whose step 5b zeroes `scheduled_transaction_splits.investment_commission` and the commission inside override split JSON for cash distributions.
- The commit-check migration should merge only after v1.22.0 is tagged; the PR says so.

## Tried and ruled out
- Reusing the whole backfill for settlement: step 5b was written for schedules from before template lines; since phase 6 that column is the sum of the split line's template lines, so 5b silently zeroes it.

## Watch out
- Redefining an existing SQL function in a later migration is fine for verify-schema, as long as schema.sql carries the final body: the replay runs the older definition first and the later CREATE OR REPLACE wins.
