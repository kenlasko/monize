-- Adjust Cost Basis investment action (issue #3344)
--
-- A dated correction of a position's total cost: no shares, no cash, no income.
-- The signed amount is stored in the existing `basis_adjustment`, in the
-- security's currency, with a total of zero. `docs/specs/adjust-cost-basis.md`
-- is the definition, and `applyBasisAdjustment` in
-- backend/src/securities/investment-replay.util.ts is the one place the basis
-- rule lives.
--
-- ADD VALUE IF NOT EXISTS is idempotent, and the value is not used within this
-- migration, so running inside the migration runner's transaction is safe.

ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'ADJUST_COST_BASIS';
