---
title: "Investment charges phase 2 (issue 2656): the commit check ships a release after its writers"
author: Node
date: 2026-12-02
branch: claude/issue-2656
cost: { minutes: 27, tokens: 177266 }
touches:
  - backend/test/integration/investment-charges.integration.spec.ts
  - docs/backend/transactions-and-money.md
  - docs/future-plans/investment-charges-tasks.md
  - docs/future-plans/investment-charges.md
  - docs/specs/investment-charges.md
  - docs/system-invariants.md
  - docs/verification-contract.md
  - backend/src/action-history/action-history.service.ts
  - backend/src/backup/restore-legacy-normalizations.spec.ts
  - backend/src/backup/restore-legacy-normalizations.ts
---

## Decided
- `20261201213205_investment_charges.sql` is expand-only. It defines `assert_investment_commission_is_charge_sum()` and installs no trigger for it. This supersedes the earlier learnings on this branch that kept the strict trigger with the writers: a pre-PR review held it to docs/database-migrations.md ("expand first, contract in a later release"), which the plan does not override.
- The integration harness installs the two constraint triggers (backend/test/helpers/investment-commission-check.ts, called from `applyRlsPolicies`), so every integration suite still holds this release's writers to INV-CHARGE-001. A later release's migration, marked `-- contract-after:`, reconciles and installs them with the same statements.
- `resolveChargePlan` keeps the STORED commission, not the sum of the stored lines: a previous-release pod can leave a commission with no line, or one changed beside lines. No line: one FEE line. One line: resized. Several lines and nothing stated: left as found, never refused.
- The cash-row category move of spec 11.4 is phase 3's migration. Nothing reads `income_category_id` until the posting query, and the by-category consumers count the cash row today.
- The charge carry across a split parent's rebuild matches looser than the bond series: `takeCarriedCharges` (same security and action) after every line has had its strict `takeCarriedSeries` match.
- `investmentRowChangedSince` compares `incomeCategoryId`; `remove()` re-reads the lines under its lock for the undo snapshot.

## Tried and ruled out
- Dropping `ON CONFLICT DO NOTHING` from the backfill's INSERT because it has no conflict target: `migration:lint` (insert-without-on-conflict) cannot see the NOT EXISTS inside the CTE and fails the file. The clause stays, with a comment.
- Sending `charges: []` and `incomeCategoryId: null` from the form on every edit into an action that takes none: a previous-release server forbids unknown fields and answers 400. They are sent only for a row that holds lines or an income category.
- Moving a charge line's category on a category delete with a reassign target in this phase: it needs the undo's moved-row record, the delete dialog's counts and a type check of the target. Left as a decision in the task list for phase 3.

## Watch out
- A spec that needs a previous-release write (a commission with no line) calls `removeInvestmentCommissionCheck` and reinstalls in `finally`; the migration-path suite does the reverse, because the real migrations install no check.
- `LEGACY_NORMALIZATIONS` entries may set `olderDespiteMarker`: migrations apply in authoring order, so a backup's marker can sort after a migration its database never ran.
