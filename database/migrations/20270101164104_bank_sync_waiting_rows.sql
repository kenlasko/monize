-- bank_sync_waiting_rows: the bank rows the person has not decided about yet
-- (issue #3488, docs/specs/bank-sync.md section 7b "Rows waiting for a
-- decision"): a row left with "Skip now", or a possible duplicate left for
-- later. Before this, a skipped row was only counted, so the next daily sync
-- imported it.
--
-- One row per bank account and external key. It claims nothing: the ledger of
-- what was imported or excepted stays bank_sync_imported_transactions. Written
-- and cleared by BankSyncWriterService.write under the bank account's row lock,
-- and cleared when the account is linked anew. Deleting the bank account (a
-- disconnect) deletes its rows.
--
-- unlisted_at is set when the person confirmed a preview the bank did not list
-- the row in: there is nothing to decide, so it no longer holds the account, but
-- it is still not imported unasked if the bank lists it again.
--
-- bank_sync_accounts.waiting_row_count is the number of rows with unlisted_at
-- NULL, set in the same transaction; above zero, the account needs its preview
-- (bankAccountNeedsPreview).
--
-- Rows skipped before this migration were never recorded, so none are added.
--
-- Direct RLS bucket (user_id, owner only): the uniform policy and the table's
-- own enable ship here, and the table joins direct_tables in
-- database/schema.sql. Excluded from every backup, as the bank accounts are.
--
-- Expand only: a new table and a new column with a default; the previous
-- release neither reads nor writes them. Idempotent: safe to run repeatedly.

CREATE TABLE IF NOT EXISTS bank_sync_waiting_rows (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bank_account_id UUID NOT NULL REFERENCES bank_sync_accounts(id) ON DELETE CASCADE,
    external_key VARCHAR(255) NOT NULL,
    booking_date DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    unlisted_at TIMESTAMPTZ,
    CONSTRAINT uq_bank_sync_waiting_rows_key
      UNIQUE (bank_account_id, external_key)
);

CREATE INDEX IF NOT EXISTS idx_bank_sync_waiting_rows_user
    ON bank_sync_waiting_rows(user_id);

DROP POLICY IF EXISTS bank_sync_waiting_rows_isolation ON bank_sync_waiting_rows;
CREATE POLICY bank_sync_waiting_rows_isolation ON bank_sync_waiting_rows
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));
ALTER TABLE bank_sync_waiting_rows ENABLE ROW LEVEL SECURITY;

ALTER TABLE bank_sync_accounts
    ADD COLUMN IF NOT EXISTS waiting_row_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE bank_sync_accounts
    DROP CONSTRAINT IF EXISTS ck_bank_sync_accounts_waiting_row_count;
ALTER TABLE bank_sync_accounts
    ADD CONSTRAINT ck_bank_sync_accounts_waiting_row_count
    CHECK (waiting_row_count >= 0);
