-- An AI assistant proposes what to do with the possible duplicates bank sync
-- holds back (issue #3486, docs/specs/bank-sync-assistant-matches.md).
--
-- bank_sync_waiting_rows: the bank rows that wait for a decision, one per
-- (Monize account, ledger key). Written by a sync that held them and by a
-- preview that found them; the stored SimpleFIN download expires after 24
-- hours and Enable Banking keeps none. Which transaction a row looks like is
-- computed when asked for, never stored.
--
-- bank_sync_decision_log: one row per decision a person approved from an
-- assistant's proposal, with the transaction's date, reference and status
-- before and after, so the person can put it back. bank_account_id and
-- transaction_id are SET NULL on delete: the log outlives both.
--
-- ai_review_requests: kind bank_sync_match, a proposal about one waiting row.
-- bank_sync_waiting_row_id is SET NULL when the row stops waiting; at most one
-- proposal is open per row.
--
-- Direct RLS bucket (user_id, owner only): the uniform policies and each
-- table's own enable ship here, and both join direct_tables in
-- database/schema.sql. Both are excluded from every backup, as the other bank
-- sync tables are.
--
-- Expand only: new tables, a nullable column and a wider CHECK. Idempotent:
-- safe to run repeatedly.

CREATE TABLE IF NOT EXISTS bank_sync_waiting_rows (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bank_account_id UUID NOT NULL REFERENCES bank_sync_accounts(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    external_key VARCHAR(255) NOT NULL,
    transaction_date DATE NOT NULL,
    amount NUMERIC(24,8) NOT NULL,
    currency_code VARCHAR(3) NOT NULL,
    payee_text TEXT,
    description TEXT,
    reference_number VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_bank_sync_waiting_rows_key UNIQUE (account_id, external_key)
);
CREATE INDEX IF NOT EXISTS idx_bank_sync_waiting_rows_user
    ON bank_sync_waiting_rows(user_id);
CREATE INDEX IF NOT EXISTS idx_bank_sync_waiting_rows_bank_account
    ON bank_sync_waiting_rows(bank_account_id);

DROP POLICY IF EXISTS bank_sync_waiting_rows_isolation ON bank_sync_waiting_rows;
CREATE POLICY bank_sync_waiting_rows_isolation ON bank_sync_waiting_rows
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));
ALTER TABLE bank_sync_waiting_rows ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS bank_sync_decision_log (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bank_account_id UUID REFERENCES bank_sync_accounts(id) ON DELETE SET NULL,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    external_key VARCHAR(255) NOT NULL,
    decision VARCHAR(10) NOT NULL DEFAULT 'keep',
    assistant_name VARCHAR(255),
    transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
    bank_date DATE NOT NULL,
    bank_amount NUMERIC(24,8) NOT NULL,
    currency_code VARCHAR(3) NOT NULL,
    bank_payee_text TEXT,
    bank_description TEXT,
    bank_reference VARCHAR(100),
    before_date DATE NOT NULL,
    before_reference VARCHAR(100),
    before_status VARCHAR(20) NOT NULL,
    after_date DATE NOT NULL,
    after_reference VARCHAR(100),
    after_status VARCHAR(20) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    undone_at TIMESTAMPTZ,
    CONSTRAINT ck_bank_sync_decision_log_decision
      CHECK (decision IN ('merge', 'keep', 'except'))
);
CREATE INDEX IF NOT EXISTS idx_bank_sync_decision_log_user
    ON bank_sync_decision_log(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bank_sync_decision_log_transaction
    ON bank_sync_decision_log(transaction_id) WHERE transaction_id IS NOT NULL;

DROP POLICY IF EXISTS bank_sync_decision_log_isolation ON bank_sync_decision_log;
CREATE POLICY bank_sync_decision_log_isolation ON bank_sync_decision_log
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));
ALTER TABLE bank_sync_decision_log ENABLE ROW LEVEL SECURITY;

ALTER TABLE ai_review_requests
    ADD COLUMN IF NOT EXISTS bank_sync_waiting_row_id UUID
    REFERENCES bank_sync_waiting_rows(id) ON DELETE SET NULL;

ALTER TABLE ai_review_requests
    DROP CONSTRAINT IF EXISTS ck_ai_review_requests_kind;
ALTER TABLE ai_review_requests
    ADD CONSTRAINT ck_ai_review_requests_kind
    CHECK (kind IN ('transaction_review', 'email_receipt', 'email_parser_draft', 'email_trade', 'bank_sync_match'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_review_requests_bank_match_open
    ON ai_review_requests(bank_sync_waiting_row_id)
    WHERE kind = 'bank_sync_match' AND status IN ('pending', 'claimed', 'proposed');
CREATE INDEX IF NOT EXISTS idx_ai_review_requests_bank_sync_waiting_row
    ON ai_review_requests(bank_sync_waiting_row_id) WHERE bank_sync_waiting_row_id IS NOT NULL;
