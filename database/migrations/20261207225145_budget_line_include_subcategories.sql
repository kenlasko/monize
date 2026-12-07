-- Budget lines that include their subcategories (issue #2910,
-- docs/specs/budget-subcategory-rollup.md).
--
-- budget_categories.include_subcategories: when true, a category line also
-- counts the rows of every descendant category that no closer line covers.
-- Defaults to false, so every existing line reads exactly as before.
--
-- Expand only: one new column with a default. The previous release neither
-- reads nor writes it, and its inserts take the default. Idempotent: safe to
-- run repeatedly.

ALTER TABLE budget_categories
    ADD COLUMN IF NOT EXISTS include_subcategories BOOLEAN NOT NULL DEFAULT false;
