-- Budget monthly plan (issue #3096, docs/specs/budget-monthly-plan.md).
--
-- budget_category_months: a budget line's planned amount for one calendar
-- month, in the budget's currency. A month with no row plans the line's own
-- amount (budget_categories.amount), so a budget with no row here behaves as
-- before. month is the first day of the month; one row per line per month.
--
-- Owned through budget_categories -> budgets.user_id: the indirect policy
-- below copies the two-hop shape of budget_period_categories.
--
-- Expand only: one new table the previous release neither reads nor writes.
-- Idempotent: safe to run repeatedly.

CREATE TABLE IF NOT EXISTS budget_category_months (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    budget_category_id UUID NOT NULL REFERENCES budget_categories(id) ON DELETE CASCADE,
    month DATE NOT NULL,
    amount NUMERIC(24, 8) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_budget_category_months_line_month
        UNIQUE (budget_category_id, month),
    CONSTRAINT chk_budget_category_months_first_day
        CHECK (EXTRACT(DAY FROM month) = 1),
    CONSTRAINT chk_budget_category_months_amount
        CHECK (amount >= 0 AND amount <= 999999999999)
);

DROP TRIGGER IF EXISTS update_budget_category_months_updated_at ON budget_category_months;
CREATE TRIGGER update_budget_category_months_updated_at
    BEFORE UPDATE ON budget_category_months
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE budget_category_months ENABLE ROW LEVEL SECURITY;

-- budget_category_months -> budget_categories -> budgets.user_id (two-hop)
DROP POLICY IF EXISTS budget_category_months_isolation ON budget_category_months;
CREATE POLICY budget_category_months_isolation ON budget_category_months
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM budget_categories bc
    JOIN budgets b ON b.id = bc.budget_id
    WHERE bc.id = budget_category_months.budget_category_id
      AND b.user_id = (SELECT app_current_user_id())))
  WITH CHECK ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM budget_categories bc
    JOIN budgets b ON b.id = bc.budget_id
    WHERE bc.id = budget_category_months.budget_category_id
      AND b.user_id = (SELECT app_current_user_id())));
