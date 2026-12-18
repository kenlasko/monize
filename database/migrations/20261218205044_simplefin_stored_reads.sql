-- bank_sync_simplefin_reads: a SimpleFIN download kept so a preview and its
-- confirmation can reuse it instead of downloading the same data again
-- (issue #3134). SimpleFIN allows about 24 requests a day and disables access
-- tokens that keep asking more often; a newly linked account needed one
-- download for its preview and another for its confirmation.
--
-- One row per complete read of a credential: the raw Account Set responses of
-- every window, as JSON, encrypted with AES-256-GCM under ENCRYPTION_KEY
-- (EncryptionService), never in plain text. access_url_hash (SHA-256 hex of
-- the access URL) ties the read to the credential it was made with, so a
-- replaced access URL never answers from the old one's data. date_from/date_to
-- is the range the read covered; reaches_present says it ran through the day
-- it was fetched, so a preview the next day may still reuse it. padded says
-- the download asked for a day more on each side (a reader outside UTC, whose
-- calendar days straddle UTC's); only a padded read answers such a reader. A read is
-- reused for 24 hours after fetched_at; expired rows are deleted by
-- BankSyncCronService.purgeExpiredReads every hour and when a newer read of the
-- credential is stored. Deleting the credential or the user deletes its rows.
--
-- Direct RLS bucket (user_id, owner only): the uniform policy and the table's
-- own enable ship here, and the table joins direct_tables in
-- database/schema.sql. Excluded from every backup (instance-local, encrypted
-- under this instance's key).
--
-- Expand only: a new table nothing earlier reads. Idempotent: safe to run
-- repeatedly.

CREATE TABLE IF NOT EXISTS bank_sync_simplefin_reads (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    credential_id UUID NOT NULL,
    access_url_hash VARCHAR(64) NOT NULL,
    date_from DATE NOT NULL,
    date_to DATE NOT NULL,
    reaches_present BOOLEAN NOT NULL,
    padded BOOLEAN NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    payload_enc TEXT NOT NULL,
    CONSTRAINT bank_sync_simplefin_reads_range_check CHECK (date_from <= date_to),
    CONSTRAINT fk_bank_sync_simplefin_reads_credential_owner
      FOREIGN KEY (credential_id, user_id) REFERENCES bank_sync_credentials(id, user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_bank_sync_simplefin_reads_credential
    ON bank_sync_simplefin_reads(credential_id, fetched_at);
CREATE INDEX IF NOT EXISTS idx_bank_sync_simplefin_reads_fetched_at
    ON bank_sync_simplefin_reads(fetched_at);

DROP POLICY IF EXISTS bank_sync_simplefin_reads_isolation ON bank_sync_simplefin_reads;
CREATE POLICY bank_sync_simplefin_reads_isolation ON bank_sync_simplefin_reads
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));
ALTER TABLE bank_sync_simplefin_reads ENABLE ROW LEVEL SECURITY;
