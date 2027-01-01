-- An AI assistant proposes what to do with the possible duplicates bank sync
-- holds back (issue #3486, docs/specs/bank-sync-assistant-matches.md).
--
-- bank_sync_waiting_rows (20270101164104) gains what the bank said about the
-- row, so an assistant can be asked about it without a download: the stored
-- SimpleFIN download expires after 24 hours and Enable Banking keeps none. NULL
-- on the rows already there, until the next preview or sync fills them in.
-- Which transaction a row looks like is computed when asked for, never stored.
--
-- bank_sync_decision_log: one row per decision a person approved from an
-- assistant's proposal, with the transaction's date, reference and status
-- before and after, so the person can put it back. transaction_id is SET NULL
-- on delete: the log outlives the transaction, and the bank connection, whose
-- account it names by the identity the bank gives it (bank_identification_hash).
-- ledger_row_id is the bank_sync_imported_transactions row the decision wrote,
-- so an undo deletes that one and never a newer one with the same key. It is no
-- foreign key: the log outlives the row, and an id that is gone refuses the undo.
--
-- ai_review_requests: kind bank_sync_match, a proposal about one waiting row.
-- bank_sync_waiting_row_id is SET NULL when the row stops waiting; at most one
-- proposal is open per row.
--
-- bank_sync_decision_log is in the direct RLS bucket (user_id, owner only): the
-- uniform policy and the table's own enable ship here, and the table joins
-- direct_tables in database/schema.sql. It is excluded from every backup, as
-- the other bank sync tables are.
--
-- Expand only: a new table, nullable columns and a wider CHECK. Idempotent:
-- safe to run repeatedly.

ALTER TABLE bank_sync_waiting_rows
    ADD COLUMN IF NOT EXISTS amount NUMERIC(24,8),
    ADD COLUMN IF NOT EXISTS currency_code VARCHAR(3),
    ADD COLUMN IF NOT EXISTS payee_text TEXT,
    ADD COLUMN IF NOT EXISTS description TEXT,
    ADD COLUMN IF NOT EXISTS reference_number VARCHAR(100);

CREATE TABLE IF NOT EXISTS bank_sync_decision_log (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    external_key VARCHAR(255) NOT NULL,
    ledger_row_id UUID NOT NULL,
    bank_identification_hash VARCHAR(255),
    decision VARCHAR(10) NOT NULL DEFAULT 'keep',
    assistant_source VARCHAR(10) NOT NULL,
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
      CHECK (decision IN ('merge', 'keep', 'except')),
    CONSTRAINT ck_bank_sync_decision_log_source
      CHECK (assistant_source IN ('monize', 'mcp'))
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
