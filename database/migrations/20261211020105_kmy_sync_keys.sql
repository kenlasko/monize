-- KMyMoney sync keys (docs/specs/kmymoney-sync.md section 4.3, issue #2977):
-- four user-owned tables that remember which Monize rows each KMyMoney id of
-- each KMyMoney file produced, so a second upload of the same file adds what
-- is new, updates what KMyMoney changed and Monize did not, and doubles
-- nothing (INV-IMPORT-005).
--
-- Pure expand: four new tables and one data backfill; nothing existing is
-- altered, so the previous release keeps working during a rolling deploy.
--
-- kmy_sync_files
--   * One row per (user, kmm-id): the KMyMoney file's identity. A NULL
--     kmm_file_id is the keyless marker: "this profile holds KMyMoney data no
--     key describes", at most one per user (uq_kmy_sync_files_user_keyless,
--     since the UNIQUE treats NULLs as distinct). It gates a first import into
--     such a profile (spec 6.3).
--
-- kmy_sync_entities
--   * One row per Monize entity a KMyMoney id produced; exactly one target
--     column is set and it is the one the kind names. Every target is ON
--     DELETE CASCADE: an entity deleted in Monize reads as unmapped.
--
-- kmy_sync_transactions / kmy_sync_transaction_rows
--   * One key per KMyMoney transaction, with its source hash and the Monize
--     fingerprint of its group, and one row per top-level Monize row of the
--     group. A row deleted in Monize cascades its link away, which is how a
--     sync sees "deleted in Monize" (spec 5.2).
--
-- None references import_jobs, which the backup does not carry. Every foreign
-- key column is indexed, so a cascade from accounts or transactions does not
-- scan these tables.
--
-- The backfill gives every user with a committed KMyMoney import the keyless
-- marker: every such import predates the keys (spec 4.3). ON CONFLICT DO
-- NOTHING on the partial unique index makes it a no-op when re-applied.

CREATE TABLE IF NOT EXISTS kmy_sync_files (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kmm_file_id VARCHAR(36),
    last_synced_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_kmy_sync_files_user_file UNIQUE (user_id, kmm_file_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_kmy_sync_files_user_keyless
    ON kmy_sync_files(user_id) WHERE kmm_file_id IS NULL;

CREATE TABLE IF NOT EXISTS kmy_sync_entities (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sync_file_id UUID NOT NULL REFERENCES kmy_sync_files(id) ON DELETE CASCADE,
    kind VARCHAR(20) NOT NULL,
    kmy_id VARCHAR(100) NOT NULL,
    account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
    category_id UUID REFERENCES categories(id) ON DELETE CASCADE,
    payee_id UUID REFERENCES payees(id) ON DELETE CASCADE,
    tag_id UUID REFERENCES tags(id) ON DELETE CASCADE,
    security_id UUID REFERENCES securities(id) ON DELETE CASCADE,
    scheduled_transaction_id UUID REFERENCES scheduled_transactions(id) ON DELETE CASCADE,
    CONSTRAINT ck_kmy_sync_entities_one_target CHECK (
        num_nonnulls(account_id, category_id, payee_id, tag_id, security_id,
                     scheduled_transaction_id) = 1
        AND CASE kind
            WHEN 'account' THEN account_id IS NOT NULL
            WHEN 'category' THEN category_id IS NOT NULL
            WHEN 'payee' THEN payee_id IS NOT NULL
            WHEN 'tag' THEN tag_id IS NOT NULL
            WHEN 'security' THEN security_id IS NOT NULL
            WHEN 'schedule' THEN scheduled_transaction_id IS NOT NULL
            ELSE false
        END
    ),
    CONSTRAINT uq_kmy_sync_entities_key UNIQUE (sync_file_id, kind, kmy_id)
);

CREATE INDEX IF NOT EXISTS idx_kmy_sync_entities_user
    ON kmy_sync_entities(user_id);
CREATE INDEX IF NOT EXISTS idx_kmy_sync_entities_account
    ON kmy_sync_entities(account_id) WHERE account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kmy_sync_entities_category
    ON kmy_sync_entities(category_id) WHERE category_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kmy_sync_entities_payee
    ON kmy_sync_entities(payee_id) WHERE payee_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kmy_sync_entities_tag
    ON kmy_sync_entities(tag_id) WHERE tag_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kmy_sync_entities_security
    ON kmy_sync_entities(security_id) WHERE security_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kmy_sync_entities_schedule
    ON kmy_sync_entities(scheduled_transaction_id)
    WHERE scheduled_transaction_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS kmy_sync_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sync_file_id UUID NOT NULL REFERENCES kmy_sync_files(id) ON DELETE CASCADE,
    kmy_transaction_id VARCHAR(100) NOT NULL,
    hash_version SMALLINT NOT NULL,
    source_hash CHAR(64) NOT NULL,
    monize_fingerprint CHAR(64) NOT NULL,
    row_count SMALLINT NOT NULL,
    source_deleted_at TIMESTAMPTZ,
    synced_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT uq_kmy_sync_transactions_key UNIQUE (sync_file_id, kmy_transaction_id)
);

CREATE INDEX IF NOT EXISTS idx_kmy_sync_transactions_user
    ON kmy_sync_transactions(user_id);

CREATE TABLE IF NOT EXISTS kmy_sync_transaction_rows (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sync_transaction_id UUID NOT NULL REFERENCES kmy_sync_transactions(id) ON DELETE CASCADE,
    transaction_id UUID REFERENCES transactions(id) ON DELETE CASCADE,
    investment_transaction_id UUID REFERENCES investment_transactions(id) ON DELETE CASCADE,
    CONSTRAINT ck_kmy_sync_transaction_rows_one_target
        CHECK (num_nonnulls(transaction_id, investment_transaction_id) = 1)
);

CREATE INDEX IF NOT EXISTS idx_kmy_sync_transaction_rows_user
    ON kmy_sync_transaction_rows(user_id);
CREATE INDEX IF NOT EXISTS idx_kmy_sync_transaction_rows_key
    ON kmy_sync_transaction_rows(sync_transaction_id);
CREATE INDEX IF NOT EXISTS idx_kmy_sync_transaction_rows_transaction
    ON kmy_sync_transaction_rows(transaction_id)
    WHERE transaction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kmy_sync_transaction_rows_investment
    ON kmy_sync_transaction_rows(investment_transaction_id)
    WHERE investment_transaction_id IS NOT NULL;

-- Row-level security: Direct bucket, the uniform policy.
DROP POLICY IF EXISTS kmy_sync_files_isolation ON kmy_sync_files;
CREATE POLICY kmy_sync_files_isolation ON kmy_sync_files
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS kmy_sync_entities_isolation ON kmy_sync_entities;
CREATE POLICY kmy_sync_entities_isolation ON kmy_sync_entities
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS kmy_sync_transactions_isolation ON kmy_sync_transactions;
CREATE POLICY kmy_sync_transactions_isolation ON kmy_sync_transactions
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS kmy_sync_transaction_rows_isolation ON kmy_sync_transaction_rows;
CREATE POLICY kmy_sync_transaction_rows_isolation ON kmy_sync_transaction_rows
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

ALTER TABLE kmy_sync_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE kmy_sync_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE kmy_sync_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE kmy_sync_transaction_rows ENABLE ROW LEVEL SECURITY;

-- The keyless marker for every user whose KMyMoney data predates the keys.
INSERT INTO kmy_sync_files (user_id, kmm_file_id, last_synced_at)
SELECT DISTINCT user_id, NULL::varchar, CURRENT_TIMESTAMP
  FROM import_jobs
 WHERE source_format = 'kmy' AND data_committed
ON CONFLICT DO NOTHING;
