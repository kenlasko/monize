-- A per-category "tax deductible" flag the user sets, replacing the Tax
-- Summary report's built-in list of category-name keywords. A category counts
-- as deductible when it, or its parent, carries the flag.
--
-- Rollout: additive, with a default, so a pod of the previous release keeps
-- inserting categories without naming the column. Every existing category
-- starts unflagged: which categories are deductible is the user's call.
-- Idempotent: ADD COLUMN IF NOT EXISTS.

ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS tax_deductible BOOLEAN NOT NULL DEFAULT false;
