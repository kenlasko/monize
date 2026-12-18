-- Account documents and reconciliation statements (discussion #3107).
--
-- account_statements: one row per account and statement date, with the
-- balance the statement printed (NULL when recorded without one). The period a
-- statement covers runs from the account's previous statement date (exclusive)
-- to its own (inclusive). uq_account_statements_account_date holds an account
-- to one statement per date (INV-STATEMENT-001), which is what makes the
-- reconcile upsert's ON CONFLICT atomic.
--
-- transaction_attachments gains two parents: account_id (a document of the
-- account as a whole) and account_statement_id (a statement's files). Both
-- cascade, so deleting an account or a statement takes its files with it and
-- the existing AFTER DELETE tombstone trigger schedules the bytes
-- (INV-ATTACHMENT-001). chk_attachment_one_parent widens to six parent
-- columns (INV-WTY-003), and the scan-pair trigger holds both halves of a pair
-- to the same account or statement as it does for the other parents
-- (INV-ATTACHMENT-002). The attachment policies are unchanged: a row with no
-- shared parent is owner-only by user_id whichever private parent it has.
--
-- Direct RLS bucket (user_id, owner only): account_statements' uniform policy
-- and its own enable ship here, and the table joins direct_tables in
-- database/schema.sql.
--
-- Expand only: a new table, two nullable columns and a widened check. A pod on
-- the previous release never writes the new columns, so the widened check
-- accepts every row it writes. Idempotent: safe to run repeatedly.

CREATE TABLE IF NOT EXISTS account_statements (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    statement_date DATE NOT NULL,
    statement_balance NUMERIC(24,8),
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_account_statements_account_date
    ON account_statements(account_id, statement_date);
CREATE INDEX IF NOT EXISTS idx_account_statements_user
    ON account_statements(user_id);

DROP TRIGGER IF EXISTS update_account_statements_updated_at ON account_statements;
CREATE TRIGGER update_account_statements_updated_at
  BEFORE UPDATE ON account_statements
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- Row-level security: the uniform Direct policy and the table's own enable.
-- ---------------------------------------------------------------------------
ALTER TABLE account_statements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS account_statements_isolation ON account_statements;
CREATE POLICY account_statements_isolation ON account_statements
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

-- ---------------------------------------------------------------------------
-- The two new attachment parents.
-- ---------------------------------------------------------------------------
ALTER TABLE transaction_attachments ADD COLUMN IF NOT EXISTS account_id UUID;
ALTER TABLE transaction_attachments ADD COLUMN IF NOT EXISTS account_statement_id UUID;
-- Asserted independently of whether ADD COLUMN did any work, so a column an
-- entity-synchronized database created first still gets its cascade. The names
-- are the ones PostgreSQL gives an inline REFERENCES, as schema.sql declares.
ALTER TABLE transaction_attachments DROP CONSTRAINT IF EXISTS transaction_attachments_account_id_fkey;
ALTER TABLE transaction_attachments ADD CONSTRAINT transaction_attachments_account_id_fkey
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE transaction_attachments DROP CONSTRAINT IF EXISTS transaction_attachments_account_statement_id_fkey;
ALTER TABLE transaction_attachments ADD CONSTRAINT transaction_attachments_account_statement_id_fkey
  FOREIGN KEY (account_statement_id) REFERENCES account_statements(id) ON DELETE CASCADE;

ALTER TABLE transaction_attachments DROP CONSTRAINT IF EXISTS chk_attachment_one_parent;
ALTER TABLE transaction_attachments ADD CONSTRAINT chk_attachment_one_parent CHECK (
  num_nonnulls(transaction_id, warranty_id, shared_group_id, shared_entry_id,
               account_id, account_statement_id) = 1);

CREATE INDEX IF NOT EXISTS idx_attachments_account
    ON transaction_attachments(account_id) WHERE account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_attachments_account_statement
    ON transaction_attachments(account_statement_id) WHERE account_statement_id IS NOT NULL;

-- A scan pair has one parent and one uploader, now compared over all six
-- parent columns. The constraint trigger that calls it is unchanged.
CREATE OR REPLACE FUNCTION check_attachment_pair_parent() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM transaction_attachments a JOIN transaction_attachments p ON p.id = a.original_of_attachment_id
    WHERE (a.id = NEW.id OR p.id = NEW.id) AND
      (a.user_id <> p.user_id OR a.transaction_id IS DISTINCT FROM p.transaction_id
       OR a.warranty_id IS DISTINCT FROM p.warranty_id OR a.shared_group_id IS DISTINCT FROM p.shared_group_id
       OR a.shared_entry_id IS DISTINCT FROM p.shared_entry_id
       OR a.account_id IS DISTINCT FROM p.account_id
       OR a.account_statement_id IS DISTINCT FROM p.account_statement_id
       OR a.document_kind <> p.document_kind
       OR p.original_of_attachment_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'A scanned document and its original must have the same parent and uploader' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
