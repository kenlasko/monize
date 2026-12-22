-- Private links between a shared entry and one of the reader's own transactions
-- (docs/future-plans/shared-expense-links.md section 4).
--
-- A link is a reference and nothing else: it moves no balance and changes
-- neither record. Deleting either one deletes only the link.
--
-- uq_shared_transaction_links_transaction decides two simultaneous links of one
-- transaction (SE-014). The policy is the private shared_* form: the effective
-- AND the real user, so a delegate reads nothing (SE-015). The insert check also
-- needs a role in the group, so a removed member can still see and delete their
-- own link but cannot make a new one.
--
-- Expand only: one new table nothing earlier reads.

CREATE TABLE IF NOT EXISTS shared_transaction_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    group_id UUID NOT NULL REFERENCES shared_groups(id) ON DELETE CASCADE,
    entry_id UUID NOT NULL,
    transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_shared_transaction_links_transaction UNIQUE (transaction_id),
    CONSTRAINT fk_shared_transaction_links_entry FOREIGN KEY (entry_id, group_id)
        REFERENCES shared_entries(id, group_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_shared_transaction_links_entry
    ON shared_transaction_links (user_id, entry_id);
ALTER TABLE shared_transaction_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS shared_transaction_links_isolation ON shared_transaction_links;
CREATE POLICY shared_transaction_links_isolation ON shared_transaction_links USING (
    (SELECT app_bypass_rls()) OR (user_id = (SELECT app_current_user_id()) AND user_id = (SELECT app_real_user_id()))
) WITH CHECK (
    (SELECT app_bypass_rls()) OR (user_id = (SELECT app_current_user_id()) AND user_id = (SELECT app_real_user_id())
        AND shared_group_role(group_id) IS NOT NULL)
);
