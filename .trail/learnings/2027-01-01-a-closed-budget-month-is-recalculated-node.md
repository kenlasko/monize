---
title: "A closed budget month is recalculated from marks the database writes, not from calls in each place that saves a transaction"
author: Node
date: 2027-01-01
branch: claude/issue-3499
cost: { minutes: 118, tokens: 735961 }
id: l-017036ec
scope: repo
status: active
src: agent
touches:
  - backend/src/budgets/budget-period.service.ts
  - backend/src/backup/restore-wipe.ts
  - backend/src/budgets/budget-locks.util.ts
  - backend/src/budgets/budget-period-actuals.ts
  - backend/src/budgets/budget-period-recalc.service.ts
  - backend/src/budgets/budget-period-restate.util.spec.ts
  - backend/src/budgets/budget-period-restate.util.ts
  - backend/src/budgets/budgets.service.ts
  - backend/src/budgets/entities/budget-ledger-change.entity.ts
  - backend/src/users/users.service.ts
---

## Decided
Ken (2027-01-01) agreed that a closed budget month is recalculated automatically when one of its transactions changes, with the settings the month was closed with. The database marks the month in the same transaction as the change, because transactions are written from many places (imports, bank sync, bulk edits, split edits, undo) and a call in each would be forgotten in the next one. The recalculation takes the marks after a write and before a budget is read.

## Tried and ruled out
- A unique index on the marks: a writer would wait for another writer, or for the recalculation that is deleting the row.
- A plain join of the old and new rows inside the update trigger: PostgreSQL keeps the plan for the connection, and the one made for a one-row edit took 70 seconds on the next update of 20,000 rows. Run through EXECUTE it takes about one second more than no trigger.
- Recalculating under the identity of whoever opens the budget: a delegate reads a cross-currency transfer at the market rate, and that figure would be saved for the owner.
- Dropping the mark when an exchange rate is missing: an import fetches rates after it commits, so a budget opened in between would stay short for good.

## Watch out
- A month closed before this release has no saved settings. A line removed since is known only as part of the recorded total, so that total moves by the change of the lines that are left.
- Every path that touches a person's budget periods locks the budgets first, without blocking foreign-key checks, or it deadlocks with a close or a recalculation.
- A new column that a budget actual reads has to be added to the changed-column list of its table's trigger.

In the code: budget_ledger_changes, budget_periods.close_settings, BudgetPeriodRecalcService.settle, lockOwnedBudgets, docs/specs/budget-closed-period-recalculation.md, INV-BUDGET-009, issue #3499.
