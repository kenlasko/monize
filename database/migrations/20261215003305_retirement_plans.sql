-- Retirement plans (docs/specs/retirement-accounts.md section 6): six tables
-- for the Taxes tool that tracks contributions to a registered plan (an
-- RRSP, a TFSA, a 401(k)) against its yearly limits.
--
--   retirement_plans             one plan: its name, holder, currency and
--                                default contribution deadline (6.1)
--   retirement_plan_accounts     the accounts a plan holds, each over an
--                                optional date range (6.2)
--   retirement_plan_limits       the plan's limits, each TOTAL or
--                                CUMULATIVE (6.3)
--   retirement_plan_kinds        what counts as a contribution: a category,
--                                a payee or transfers in, optionally against
--                                a limit and on a tax form line (6.4)
--   retirement_plan_years        a year's own deadline (6.5)
--   retirement_plan_limit_years  a limit's figure for one year (6.6)
--
-- The module never writes the ledger (RA-1): nothing here references a
-- transaction, and deleting a plan, a kind's category or its payee changes
-- no posted row.
--
-- Same-owner by construction, as every reference into the tax tables is:
-- each reference to a user-owned row is a composite foreign key with
-- user_id, so no row can name another user's plan, account, category,
-- payee, form or limit. accounts gains the (id, user_id) unique it needs.
-- Two references are tighter still: a kind's limit is keyed on
-- (limit_id, plan_id), so it is a limit of the kind's own plan, and its line
-- on (tax_form_line_id, tax_form_id), so the line belongs to the kind's form,
-- as category_tax_lines holds it.
--
-- A kind's optional references clear only their own column on delete
-- (ON DELETE SET NULL (column)): a deleted category or payee leaves the kind
-- with nothing to match on, which counts nothing (spec 6.4); a deleted limit
-- leaves the kind counted against none. A kind whose form becomes NULL loses
-- its line with it, by trigger, so chk_retirement_plan_kinds_tax_line_needs_form
-- never refuses a form delete, whose two foreign-key actions run in an order
-- the schema cannot choose.
--
-- Not here, by design: the rule that one account's date ranges never overlap
-- across the owner's plans is a service check under the plan lock (spec 6.2,
-- RA-2), not an exclusion constraint.
--
-- Every table is in the Direct RLS bucket (user_id, owner only), so each
-- ships the uniform policy and its own ENABLE here, and joins direct_tables
-- in database/schema.sql.
--
-- Expand only: six new tables nothing earlier reads, and a unique key on
-- accounts that every existing row already satisfies (id is the primary
-- key). Idempotent: safe to run repeatedly.

-- Checked in pg_constraint rather than dropped and re-added: on a rerun the
-- plan-account foreign key depends on it, and the drop would be refused.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'uq_accounts_id_user'
                      AND conrelid = 'accounts'::regclass) THEN
        ALTER TABLE accounts ADD CONSTRAINT uq_accounts_id_user UNIQUE (id, user_id);
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- retirement_plans (6.1)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS retirement_plans (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    -- Whose plan it is, such as a spouse's; free text.
    holder_name VARCHAR(255),
    -- What the plan's figures are converted to and shown in.
    currency_code VARCHAR(3) NOT NULL REFERENCES currencies(code),
    -- The default deadline of year N: this month and day in calendar year
    -- N + deadline_year_offset, the day clamped to the month's length.
    deadline_month SMALLINT NOT NULL DEFAULT 12,
    deadline_day SMALLINT NOT NULL DEFAULT 31,
    deadline_year_offset SMALLINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_retirement_plans_user_name UNIQUE (user_id, name),
    -- The target of every child table's (plan_id, user_id) key.
    CONSTRAINT uq_retirement_plans_id_user UNIQUE (id, user_id),
    CONSTRAINT chk_retirement_plans_deadline_month
        CHECK (deadline_month BETWEEN 1 AND 12),
    CONSTRAINT chk_retirement_plans_deadline_day
        CHECK (deadline_day BETWEEN 1 AND 31),
    CONSTRAINT chk_retirement_plans_deadline_year_offset
        CHECK (deadline_year_offset IN (0, 1))
);

DROP TRIGGER IF EXISTS update_retirement_plans_updated_at ON retirement_plans;
CREATE TRIGGER update_retirement_plans_updated_at
  BEFORE UPDATE ON retirement_plans
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- retirement_plan_accounts (6.2)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS retirement_plan_accounts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL,
    account_id UUID NOT NULL,
    -- The account is in the plan from valid_from through valid_to, both
    -- inclusive; NULL is open-ended.
    valid_from DATE,
    valid_to DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_retirement_plan_accounts_valid_range
        CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to)
);

ALTER TABLE retirement_plan_accounts DROP CONSTRAINT IF EXISTS fk_retirement_plan_accounts_plan_owner;
ALTER TABLE retirement_plan_accounts ADD CONSTRAINT fk_retirement_plan_accounts_plan_owner
    FOREIGN KEY (plan_id, user_id) REFERENCES retirement_plans(id, user_id) ON DELETE CASCADE;

ALTER TABLE retirement_plan_accounts DROP CONSTRAINT IF EXISTS fk_retirement_plan_accounts_account_owner;
ALTER TABLE retirement_plan_accounts ADD CONSTRAINT fk_retirement_plan_accounts_account_owner
    FOREIGN KEY (account_id, user_id) REFERENCES accounts(id, user_id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_retirement_plan_accounts_user ON retirement_plan_accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_retirement_plan_accounts_plan ON retirement_plan_accounts(plan_id);
CREATE INDEX IF NOT EXISTS idx_retirement_plan_accounts_account ON retirement_plan_accounts(account_id);

DROP TRIGGER IF EXISTS update_retirement_plan_accounts_updated_at ON retirement_plan_accounts;
CREATE TRIGGER update_retirement_plan_accounts_updated_at
  BEFORE UPDATE ON retirement_plan_accounts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- retirement_plan_limits (6.3)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS retirement_plan_limits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL,
    name VARCHAR(255) NOT NULL,
    -- The order the plan's limits are listed in, from 0.
    position SMALLINT NOT NULL DEFAULT 0,
    -- TOTAL: a year's room is its entered figure. CUMULATIVE: the room
    -- carries the unused figures of every earlier year (spec decision 6).
    room_mode VARCHAR(20) NOT NULL DEFAULT 'TOTAL',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_retirement_plan_limits_plan_name UNIQUE (plan_id, name),
    -- The target of a kind's (limit_id, plan_id) key: a limit of its own plan.
    CONSTRAINT uq_retirement_plan_limits_id_plan UNIQUE (id, plan_id),
    -- The target of a limit year's (limit_id, user_id) key.
    CONSTRAINT uq_retirement_plan_limits_id_user UNIQUE (id, user_id),
    CONSTRAINT chk_retirement_plan_limits_room_mode
        CHECK (room_mode IN ('TOTAL', 'CUMULATIVE'))
);

ALTER TABLE retirement_plan_limits DROP CONSTRAINT IF EXISTS fk_retirement_plan_limits_plan_owner;
ALTER TABLE retirement_plan_limits ADD CONSTRAINT fk_retirement_plan_limits_plan_owner
    FOREIGN KEY (plan_id, user_id) REFERENCES retirement_plans(id, user_id) ON DELETE CASCADE;

-- plan_id lookups use uq_retirement_plan_limits_plan_name's leading column.
CREATE INDEX IF NOT EXISTS idx_retirement_plan_limits_user ON retirement_plan_limits(user_id);

DROP TRIGGER IF EXISTS update_retirement_plan_limits_updated_at ON retirement_plan_limits;
CREATE TRIGGER update_retirement_plan_limits_updated_at
  BEFORE UPDATE ON retirement_plan_limits
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- retirement_plan_kinds (6.4)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS retirement_plan_kinds (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL,
    name VARCHAR(255) NOT NULL,
    -- The order the kinds are tried in, from 0; the first match wins (RA-2).
    position SMALLINT NOT NULL DEFAULT 0,
    -- The limit this kind's rows count against; NULL counts against none.
    limit_id UUID,
    -- The matchers. A kind with none of them counts nothing.
    category_id UUID,
    payee_id UUID,
    match_transfers_in BOOLEAN NOT NULL DEFAULT false,
    -- How the Tax Summary reports this kind's rows; NULL leaves them under
    -- their categories.
    tax_treatment VARCHAR(20),
    tax_form_id UUID,
    -- A line of tax_form_id, never of another form.
    tax_form_line_id UUID,
    -- Which copy of the form, such as "2"; free text.
    tax_form_copy VARCHAR(50),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_retirement_plan_kinds_plan_name UNIQUE (plan_id, name),
    CONSTRAINT chk_retirement_plan_kinds_tax_treatment
        CHECK (tax_treatment IN ('DEDUCTIBLE', 'CREDIT', 'INFORMATIONAL')),
    -- A form, line or copy only with a treatment (spec 6.4).
    CONSTRAINT chk_retirement_plan_kinds_tax_fields_need_treatment
        CHECK (tax_treatment IS NOT NULL
               OR (tax_form_id IS NULL AND tax_form_line_id IS NULL AND tax_form_copy IS NULL)),
    -- A line without a form is refused. The composite foreign key below is
    -- MATCH SIMPLE, so on its own it would accept a line beside a NULL form.
    CONSTRAINT chk_retirement_plan_kinds_tax_line_needs_form
        CHECK (tax_form_line_id IS NULL OR tax_form_id IS NOT NULL)
);

ALTER TABLE retirement_plan_kinds DROP CONSTRAINT IF EXISTS fk_retirement_plan_kinds_plan_owner;
ALTER TABLE retirement_plan_kinds ADD CONSTRAINT fk_retirement_plan_kinds_plan_owner
    FOREIGN KEY (plan_id, user_id) REFERENCES retirement_plans(id, user_id) ON DELETE CASCADE;

ALTER TABLE retirement_plan_kinds DROP CONSTRAINT IF EXISTS fk_retirement_plan_kinds_limit;
ALTER TABLE retirement_plan_kinds ADD CONSTRAINT fk_retirement_plan_kinds_limit
    FOREIGN KEY (limit_id, plan_id) REFERENCES retirement_plan_limits(id, plan_id)
    ON DELETE SET NULL (limit_id);

ALTER TABLE retirement_plan_kinds DROP CONSTRAINT IF EXISTS fk_retirement_plan_kinds_category_owner;
ALTER TABLE retirement_plan_kinds ADD CONSTRAINT fk_retirement_plan_kinds_category_owner
    FOREIGN KEY (category_id, user_id) REFERENCES categories(id, user_id)
    ON DELETE SET NULL (category_id);

ALTER TABLE retirement_plan_kinds DROP CONSTRAINT IF EXISTS fk_retirement_plan_kinds_payee_owner;
ALTER TABLE retirement_plan_kinds ADD CONSTRAINT fk_retirement_plan_kinds_payee_owner
    FOREIGN KEY (payee_id, user_id) REFERENCES payees(id, user_id)
    ON DELETE SET NULL (payee_id);

ALTER TABLE retirement_plan_kinds DROP CONSTRAINT IF EXISTS fk_retirement_plan_kinds_tax_form_owner;
ALTER TABLE retirement_plan_kinds ADD CONSTRAINT fk_retirement_plan_kinds_tax_form_owner
    FOREIGN KEY (tax_form_id, user_id) REFERENCES tax_forms(id, user_id)
    ON DELETE SET NULL (tax_form_id);

ALTER TABLE retirement_plan_kinds DROP CONSTRAINT IF EXISTS fk_retirement_plan_kinds_tax_form_line;
ALTER TABLE retirement_plan_kinds ADD CONSTRAINT fk_retirement_plan_kinds_tax_form_line
    FOREIGN KEY (tax_form_line_id, tax_form_id) REFERENCES tax_form_lines(id, tax_form_id)
    ON DELETE SET NULL (tax_form_line_id);

-- plan_id lookups use uq_retirement_plan_kinds_plan_name's leading column.
CREATE INDEX IF NOT EXISTS idx_retirement_plan_kinds_user ON retirement_plan_kinds(user_id);
CREATE INDEX IF NOT EXISTS idx_retirement_plan_kinds_limit ON retirement_plan_kinds(limit_id);
CREATE INDEX IF NOT EXISTS idx_retirement_plan_kinds_category ON retirement_plan_kinds(category_id);
CREATE INDEX IF NOT EXISTS idx_retirement_plan_kinds_payee ON retirement_plan_kinds(payee_id);
CREATE INDEX IF NOT EXISTS idx_retirement_plan_kinds_tax_form ON retirement_plan_kinds(tax_form_id);
CREATE INDEX IF NOT EXISTS idx_retirement_plan_kinds_tax_form_line ON retirement_plan_kinds(tax_form_line_id);

DROP TRIGGER IF EXISTS update_retirement_plan_kinds_updated_at ON retirement_plan_kinds;
CREATE TRIGGER update_retirement_plan_kinds_updated_at
  BEFORE UPDATE ON retirement_plan_kinds
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- A kind whose form becomes NULL (a form delete's SET NULL, or a write)
-- loses its line with it, so chk_retirement_plan_kinds_tax_line_needs_form
-- never refuses the form delete and no line is left behind its form.
CREATE OR REPLACE FUNCTION retirement_plan_kinds_clear_tax_line_without_form() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW.tax_form_id IS NULL THEN
        NEW.tax_form_line_id := NULL;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_retirement_plan_kinds_clear_tax_line_without_form ON retirement_plan_kinds;
CREATE TRIGGER trg_retirement_plan_kinds_clear_tax_line_without_form
    BEFORE UPDATE OF tax_form_id ON retirement_plan_kinds
    FOR EACH ROW EXECUTE FUNCTION retirement_plan_kinds_clear_tax_line_without_form();

-- ---------------------------------------------------------------------------
-- retirement_plan_years (6.5)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS retirement_plan_years (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL,
    tax_year SMALLINT NOT NULL,
    -- This year's own deadline; NULL uses the plan's default.
    deadline DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_retirement_plan_years_plan_year UNIQUE (plan_id, tax_year),
    CONSTRAINT chk_retirement_plan_years_tax_year
        CHECK (tax_year BETWEEN 1900 AND 2100)
);

ALTER TABLE retirement_plan_years DROP CONSTRAINT IF EXISTS fk_retirement_plan_years_plan_owner;
ALTER TABLE retirement_plan_years ADD CONSTRAINT fk_retirement_plan_years_plan_owner
    FOREIGN KEY (plan_id, user_id) REFERENCES retirement_plans(id, user_id) ON DELETE CASCADE;

-- plan_id lookups use uq_retirement_plan_years_plan_year's leading column.
CREATE INDEX IF NOT EXISTS idx_retirement_plan_years_user ON retirement_plan_years(user_id);

DROP TRIGGER IF EXISTS update_retirement_plan_years_updated_at ON retirement_plan_years;
CREATE TRIGGER update_retirement_plan_years_updated_at
  BEFORE UPDATE ON retirement_plan_years
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- retirement_plan_limit_years (6.6)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS retirement_plan_limit_years (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    limit_id UUID NOT NULL,
    tax_year SMALLINT NOT NULL,
    -- The limit's figure for the year, in the plan's currency.
    amount NUMERIC(24,8) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_retirement_plan_limit_years_limit_year UNIQUE (limit_id, tax_year),
    CONSTRAINT chk_retirement_plan_limit_years_tax_year
        CHECK (tax_year BETWEEN 1900 AND 2100),
    CONSTRAINT chk_retirement_plan_limit_years_amount
        CHECK (amount >= 0)
);

ALTER TABLE retirement_plan_limit_years DROP CONSTRAINT IF EXISTS fk_retirement_plan_limit_years_limit_owner;
ALTER TABLE retirement_plan_limit_years ADD CONSTRAINT fk_retirement_plan_limit_years_limit_owner
    FOREIGN KEY (limit_id, user_id) REFERENCES retirement_plan_limits(id, user_id) ON DELETE CASCADE;

-- limit_id lookups use uq_retirement_plan_limit_years_limit_year's leading column.
CREATE INDEX IF NOT EXISTS idx_retirement_plan_limit_years_user ON retirement_plan_limit_years(user_id);

DROP TRIGGER IF EXISTS update_retirement_plan_limit_years_updated_at ON retirement_plan_limit_years;
CREATE TRIGGER update_retirement_plan_limit_years_updated_at
  BEFORE UPDATE ON retirement_plan_limit_years
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- Row-level security: the uniform Direct policy and each table's own enable.
-- ---------------------------------------------------------------------------
ALTER TABLE retirement_plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS retirement_plans_isolation ON retirement_plans;
CREATE POLICY retirement_plans_isolation ON retirement_plans
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

ALTER TABLE retirement_plan_accounts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS retirement_plan_accounts_isolation ON retirement_plan_accounts;
CREATE POLICY retirement_plan_accounts_isolation ON retirement_plan_accounts
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

ALTER TABLE retirement_plan_limits ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS retirement_plan_limits_isolation ON retirement_plan_limits;
CREATE POLICY retirement_plan_limits_isolation ON retirement_plan_limits
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

ALTER TABLE retirement_plan_kinds ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS retirement_plan_kinds_isolation ON retirement_plan_kinds;
CREATE POLICY retirement_plan_kinds_isolation ON retirement_plan_kinds
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

ALTER TABLE retirement_plan_years ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS retirement_plan_years_isolation ON retirement_plan_years;
CREATE POLICY retirement_plan_years_isolation ON retirement_plan_years
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

ALTER TABLE retirement_plan_limit_years ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS retirement_plan_limit_years_isolation ON retirement_plan_limit_years;
CREATE POLICY retirement_plan_limit_years_isolation ON retirement_plan_limit_years
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));
