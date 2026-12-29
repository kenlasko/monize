-- Budget wizard drafts: the unfinished work of a person in the Create Budget
-- wizard, saved as they go so a reload, an expired session or an upgrade does
-- not lose it (docs/specs/budget-wizard-draft.md).
--
-- One per person, which the unique user_id decides. `payload` is the client's
-- own document, in the shape `format_version` names; the server checks its size
-- and never its meaning. The ids inside have no foreign key on purpose: a draft
-- never stops a category or an account from being deleted, and the wizard names
-- the ones that are gone when the draft is resumed.
--
-- `revision` and `session_id` decide whether a save may overwrite the row: one
-- open wizard is one session.
--
-- A draft that was used or discarded leaves its row, closed and without its
-- payload, until the person's next draft takes the place: a first save that was
-- delayed on the way must find that its draft is over, not that there is none.
--
-- Expand only: a new table, with its policy and its own enable
-- (database/CLAUDE.md, row-level security rule 1).

CREATE TABLE IF NOT EXISTS budget_wizard_drafts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id UUID NOT NULL,
    revision INTEGER NOT NULL,
    format_version INTEGER NOT NULL,
    payload JSONB,
    closed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_budget_wizard_drafts_user UNIQUE (user_id),
    CONSTRAINT chk_budget_wizard_drafts_closed
        CHECK ((closed_at IS NULL) = (payload IS NOT NULL))
);

DROP TRIGGER IF EXISTS update_budget_wizard_drafts_updated_at ON budget_wizard_drafts;
CREATE TRIGGER update_budget_wizard_drafts_updated_at
  BEFORE UPDATE ON budget_wizard_drafts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP POLICY IF EXISTS budget_wizard_drafts_isolation ON budget_wizard_drafts;
CREATE POLICY budget_wizard_drafts_isolation ON budget_wizard_drafts
  USING (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  )
  WITH CHECK (
    user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls())
  );

ALTER TABLE budget_wizard_drafts ENABLE ROW LEVEL SECURITY;
