-- import_source_accounts: which Monize account a bank account's OFX statements
-- go to, as the person confirmed it on an import (issue #3399,
-- docs/specs/ofx-statement-accounts.md).
--
-- The bank's account number is never stored: identity_hash is an HMAC-SHA256
-- of the statement's own account identity under a key derived from this
-- installation's JWT_SECRET, and account_masked is its last four characters
-- for the screen. key_id names the key, so a row hashed under a JWT_SECRET
-- since replaced is known to say nothing. One row per user and bank account;
-- several bank accounts may name one Monize account, which the import asks
-- about.
--
-- Direct RLS bucket (user_id, owner only): the uniform policy and the table's
-- own enable ship here, and the table joins direct_tables in
-- database/schema.sql. Excluded from every backup: the hash means nothing
-- under another installation's key.
--
-- Expand only: a new table nothing earlier reads. Idempotent: safe to run
-- repeatedly.

CREATE TABLE IF NOT EXISTS import_source_accounts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key_id VARCHAR(16) NOT NULL,
    identity_hash VARCHAR(64) NOT NULL,
    account_masked VARCHAR(50) NOT NULL,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_import_source_accounts_user_identity
      UNIQUE (user_id, identity_hash)
);
CREATE INDEX IF NOT EXISTS idx_import_source_accounts_account
    ON import_source_accounts(account_id);

DROP POLICY IF EXISTS import_source_accounts_isolation ON import_source_accounts;
CREATE POLICY import_source_accounts_isolation ON import_source_accounts
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));
ALTER TABLE import_source_accounts ENABLE ROW LEVEL SECURITY;
