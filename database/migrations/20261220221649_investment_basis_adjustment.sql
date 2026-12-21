-- The basis an exercised or assigned option hands to its stock leg (issue
-- #3166, docs/specs/stock-options.md section 6.3, invariants SO-3 and SO-6)
--
-- basis_adjustment is set only on a BUY or SELL linked (linked_transaction_id)
-- to an EXERCISE or ASSIGNMENT: the option's basis or credit relieved for the
-- units, in the row's currency, added to the acquisition cost of a purchase or
-- to the proceeds of a sale. It moves no cash. NULL on such a leg means the
-- option's basis was unknown, so the leg's basis (or proceeds) is unknown too.
-- An employee option exercise's BUY (linked to its OPTION_EXERCISE) stores the
-- spread a non-qualified grant adds to the basis, 0 for an incentive grant,
-- and its SELL stores 0. Every other row leaves it NULL and reads no
-- adjustment.
--
-- Expand only: a new nullable column the previous release never reads.
-- Idempotent: safe to run repeatedly.

ALTER TABLE investment_transactions ADD COLUMN IF NOT EXISTS basis_adjustment NUMERIC(24, 8);
