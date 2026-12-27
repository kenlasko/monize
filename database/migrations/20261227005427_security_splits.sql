-- The split history of a security (issue #3324,
-- docs/specs/security-split-history.md): the stock splits it had, by date and
-- ratio, as a record. A row changes no holding and no cost basis; a split that
-- multiplies a position is an investment transaction with action SPLIT.
--
-- The ratio is kept as the two numbers that were announced (3 new for 2 old),
-- so a 1-for-3 split is not stored as a rounded 0.33333333.
--
-- One row per security and date: importing the same Microsoft Money file again
-- adds nothing (INSERT ... ON CONFLICT DO NOTHING on this constraint).
--
-- Expand only: a new table, with its policy and its own enable
-- (database/CLAUDE.md, row-level security rule 1).

CREATE TABLE IF NOT EXISTS security_splits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    security_id UUID NOT NULL REFERENCES securities(id) ON DELETE CASCADE,
    split_date DATE NOT NULL,
    new_shares NUMERIC(20, 8) NOT NULL,
    old_shares NUMERIC(20, 8) NOT NULL,
    source VARCHAR(20) NOT NULL DEFAULT 'MANUAL',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_security_splits_security_date UNIQUE (security_id, split_date),
    CONSTRAINT security_splits_shares_check CHECK (new_shares > 0 AND old_shares > 0),
    CONSTRAINT security_splits_source_check CHECK (source IN ('MANUAL', 'MICROSOFT_MONEY'))
);

CREATE INDEX IF NOT EXISTS idx_security_splits_user ON security_splits(user_id);

DROP TRIGGER IF EXISTS update_security_splits_updated_at ON security_splits;
CREATE TRIGGER update_security_splits_updated_at
  BEFORE UPDATE ON security_splits
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS security_splits_isolation ON security_splits;
CREATE POLICY security_splits_isolation ON security_splits
  USING (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  )
  WITH CHECK (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  );

ALTER TABLE security_splits ENABLE ROW LEVEL SECURITY;
