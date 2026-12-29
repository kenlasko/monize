-- Saved filters: a name a person gives to the filters they have on, on one of
-- the pages that has them, so one click brings them back on any device.
--
-- `filters` is the page's own URL parameters (lists of ids, a period name, a
-- search text). The client owns what they mean; the server checks their shape
-- (is-saved-filter-params.validator.ts) and rewrites only the ids inside, when
-- a payee is merged or a backup is restored. No foreign key covers those ids,
-- on purpose: a saved filter never stops an account, payee, category or tag
-- from being deleted, and an id that is gone stays in it and matches nothing.
--
-- One name per person and page, ignoring case. The unique index also serves the
-- list (one person's filters on one page, by name), so it is the only one.
--
-- Expand only: a new table, with its policy and its own enable
-- (database/CLAUDE.md, row-level security rule 1).

CREATE TABLE IF NOT EXISTS saved_filters (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    surface VARCHAR(20) NOT NULL,
    name VARCHAR(100) NOT NULL,
    filters JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT saved_filters_surface_check CHECK (surface IN ('transactions', 'bills', 'investmentCash', 'investmentTrades'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_saved_filters_user_surface_name
    ON saved_filters (user_id, surface, lower(name));

DROP TRIGGER IF EXISTS update_saved_filters_updated_at ON saved_filters;
CREATE TRIGGER update_saved_filters_updated_at
  BEFORE UPDATE ON saved_filters
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS saved_filters_isolation ON saved_filters;
CREATE POLICY saved_filters_isolation ON saved_filters
  USING (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  )
  WITH CHECK (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  );

ALTER TABLE saved_filters ENABLE ROW LEVEL SECURITY;
