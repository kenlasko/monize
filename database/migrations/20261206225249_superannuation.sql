-- Australian superannuation (docs/specs/superannuation.md): which investment
-- accounts are super funds, and the owner's contribution caps and the
-- categories that classify contributions and in-fund deductions.
--
-- Expand only; idempotent: safe to run multiple times.

CREATE TABLE IF NOT EXISTS superannuation_funds (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- The brokerage half of an investment pair, or a standalone investment
    -- account; its linked cash half belongs to the same fund.
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    -- When the member meets a condition of release (preservation age and
    -- retirement, or another); NULL when the owner has not said.
    preservation_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_superannuation_funds_account UNIQUE (account_id)
);

CREATE INDEX IF NOT EXISTS idx_superannuation_funds_user ON superannuation_funds(user_id);

DROP TRIGGER IF EXISTS update_superannuation_funds_updated_at ON superannuation_funds;
CREATE TRIGGER update_superannuation_funds_updated_at
  BEFORE UPDATE ON superannuation_funds
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE superannuation_funds ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS superannuation_funds_isolation ON superannuation_funds;
CREATE POLICY superannuation_funds_isolation ON superannuation_funds
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

CREATE TABLE IF NOT EXISTS superannuation_settings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- Yearly caps, in currency_code; the owner keeps them current.
    concessional_cap NUMERIC(24, 8) NOT NULL,
    non_concessional_cap NUMERIC(24, 8) NOT NULL,
    currency_code VARCHAR(3) NOT NULL REFERENCES currencies(code),
    -- The category each kind of fund row carries. A role left NULL is not
    -- counted. Deleting the category clears the role, not the ledger.
    employer_category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    salary_sacrifice_category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    personal_concessional_category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    non_concessional_category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    fees_category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    insurance_category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    tax_category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_superannuation_settings_user UNIQUE (user_id),
    CONSTRAINT chk_superannuation_settings_caps CHECK (concessional_cap >= 0 AND non_concessional_cap >= 0)
);

DROP TRIGGER IF EXISTS update_superannuation_settings_updated_at ON superannuation_settings;
CREATE TRIGGER update_superannuation_settings_updated_at
  BEFORE UPDATE ON superannuation_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE superannuation_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS superannuation_settings_isolation ON superannuation_settings;
CREATE POLICY superannuation_settings_isolation ON superannuation_settings
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));
