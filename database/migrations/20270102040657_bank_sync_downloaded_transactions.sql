-- The read-only list "Downloaded transactions" of a bank account (issue #3493,
-- docs/specs/bank-sync.md section 7c): what the last download held and what
-- happened to each row.
--
-- bank_sync_imported_transactions.outcome: how a bank row came to be in Monize.
-- 'imported', 'merged' into a transaction already there, 'kept' (that
-- transaction left as it was), or 'replaced' (imported after that transaction
-- was deleted). Before this, the first three looked the same. NULL on the rows
-- already there, whose outcome was never recorded: they are shown as "already in
-- Monize", so nothing is backfilled. NULL on an exception too, which
-- excluded_at already says.
--
-- bank_sync_last_downloads: one row per bank account, replaced by each new
-- download of that account, whichever the provider. rows_enc is the list of its
-- transactions (the fields the planner read, never the provider's raw answer),
-- encrypted with EncryptionService. It is no cache: nothing is imported or
-- reviewed from it, so it changes no window and no request budget. It is deleted
-- when the bank account is unlinked or linked to another account, and with the
-- bank account (a disconnect).
--
-- Direct RLS bucket (user_id, owner only): the uniform policy and the table's
-- own enable ship here, and the table joins direct_tables in
-- database/schema.sql. Excluded from every backup, as the other bank sync tables
-- are.
--
-- Expand only: a nullable column and a new table, which the previous release
-- neither reads nor writes. Idempotent: safe to run repeatedly.

ALTER TABLE bank_sync_imported_transactions
    ADD COLUMN IF NOT EXISTS outcome VARCHAR(10);

ALTER TABLE bank_sync_imported_transactions
    DROP CONSTRAINT IF EXISTS ck_bank_sync_imported_transactions_outcome;
ALTER TABLE bank_sync_imported_transactions
    ADD CONSTRAINT ck_bank_sync_imported_transactions_outcome
    CHECK (outcome IN ('imported', 'merged', 'kept', 'replaced'));

CREATE TABLE IF NOT EXISTS bank_sync_last_downloads (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bank_account_id UUID NOT NULL REFERENCES bank_sync_accounts(id) ON DELETE CASCADE,
    fetched_at TIMESTAMPTZ NOT NULL,
    date_from DATE NOT NULL,
    date_to DATE NOT NULL,
    pending_count INTEGER NOT NULL DEFAULT 0,
    rows_enc TEXT NOT NULL,
    CONSTRAINT uq_bank_sync_last_downloads_bank_account
      UNIQUE (bank_account_id),
    CONSTRAINT ck_bank_sync_last_downloads_pending_count
      CHECK (pending_count >= 0)
);

CREATE INDEX IF NOT EXISTS idx_bank_sync_last_downloads_user
    ON bank_sync_last_downloads(user_id);

DROP POLICY IF EXISTS bank_sync_last_downloads_isolation ON bank_sync_last_downloads;
CREATE POLICY bank_sync_last_downloads_isolation ON bank_sync_last_downloads
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));
ALTER TABLE bank_sync_last_downloads ENABLE ROW LEVEL SECURITY;
