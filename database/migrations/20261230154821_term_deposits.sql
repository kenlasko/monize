-- The contract terms of a GIC or other term deposit (issue #3394,
-- docs/specs/term-deposits.md section 4): one row per contractual term, held
-- either as a security or as an account of its own.
--
-- Every term is optional, and NULL is "not known". The CHECKs below pass on
-- NULL, so a maturity date alone is a valid row.
--
-- A renewal is a new row that names the one before it (previous_id). Nothing
-- computed is stored: no status, no accrued interest and, for a security, no
-- principal.
--
-- Expand only: a new table, with its policy and its own enable
-- (database/CLAUDE.md, row-level security rule 1).

CREATE TABLE IF NOT EXISTS term_deposits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    security_id UUID REFERENCES securities(id) ON DELETE CASCADE,
    account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
    previous_id UUID REFERENCES term_deposits(id) ON DELETE SET NULL, -- the term this one renews
    contract_number VARCHAR(100),
    principal NUMERIC(24, 8),       -- account-held only; a security's comes from its ledger
    closed_on DATE,                 -- account-held only; the day it was paid out or renewed
    annual_rate NUMERIC(8, 4),      -- percent: 3.3000 is 3.3%
    issue_date DATE,                -- first day that earns interest
    maturity_date DATE,             -- this day earns nothing
    payment_frequency VARCHAR(12),
    payment_day VARCHAR(10),
    compounding VARCHAR(12),
    day_count VARCHAR(16),          -- NULL is "not stated"
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_term_deposits_security UNIQUE (security_id),
    CONSTRAINT term_deposits_source_check
        CHECK ((security_id IS NULL) <> (account_id IS NULL)),
    CONSTRAINT term_deposits_account_only_check
        CHECK (account_id IS NOT NULL OR (principal IS NULL AND closed_on IS NULL)),
    CONSTRAINT term_deposits_previous_check CHECK (previous_id <> id),
    CONSTRAINT term_deposits_principal_check CHECK (principal > 0),
    CONSTRAINT term_deposits_annual_rate_check
        CHECK (annual_rate >= 0 AND annual_rate <= 1000),
    CONSTRAINT term_deposits_dates_check CHECK (maturity_date > issue_date),
    CONSTRAINT term_deposits_closed_on_check CHECK (closed_on >= issue_date),
    CONSTRAINT term_deposits_payment_frequency_check
        CHECK (payment_frequency IN ('MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL', 'AT_MATURITY')),
    CONSTRAINT term_deposits_payment_day_check
        CHECK (payment_day IN ('ISSUE_DAY', 'MONTH_END')),
    CONSTRAINT term_deposits_compounding_check
        CHECK (compounding IN ('NONE', 'MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL')),
    CONSTRAINT term_deposits_day_count_check
        CHECK (day_count IN ('ACTUAL_365_366', 'ACTUAL_365', 'ACTUAL_360', 'THIRTY_360'))
);

CREATE INDEX IF NOT EXISTS idx_term_deposits_user ON term_deposits(user_id);
CREATE INDEX IF NOT EXISTS idx_term_deposits_account ON term_deposits(account_id);
CREATE INDEX IF NOT EXISTS idx_term_deposits_previous ON term_deposits(previous_id);

DROP TRIGGER IF EXISTS update_term_deposits_updated_at ON term_deposits;
CREATE TRIGGER update_term_deposits_updated_at
  BEFORE UPDATE ON term_deposits
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS term_deposits_isolation ON term_deposits;
CREATE POLICY term_deposits_isolation ON term_deposits
  USING (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  )
  WITH CHECK (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  );

ALTER TABLE term_deposits ENABLE ROW LEVEL SECURITY;
