-- The budget float line (docs/specs/budget-float-line.md).
--
-- budget_categories.is_float: a line with no category whose actual is the
-- spending in the budget's scope that no other line counts. At most one per
-- budget (uq_budget_categories_float), and it names no category, no transfer
-- account, and is neither income nor a transfer (chk_budget_categories_float),
-- INV-BUDGET-006.
--
-- Expand only: one new column with a default, every existing row false. The
-- previous release neither reads nor writes it, and its inserts take the
-- default, which both constraints accept. Idempotent: safe to run repeatedly.

ALTER TABLE budget_categories
    ADD COLUMN IF NOT EXISTS is_float BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE budget_categories DROP CONSTRAINT IF EXISTS chk_budget_categories_float;
ALTER TABLE budget_categories ADD CONSTRAINT chk_budget_categories_float
    CHECK (
        NOT is_float
        OR (category_id IS NULL
            AND transfer_account_id IS NULL
            AND is_income IS NOT TRUE
            AND is_transfer IS NOT TRUE)
    );

CREATE UNIQUE INDEX IF NOT EXISTS uq_budget_categories_float
    ON budget_categories (budget_id) WHERE is_float;
