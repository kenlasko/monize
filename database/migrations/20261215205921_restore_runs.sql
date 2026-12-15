-- restore_runs: one row per backup restore, so the client can poll how it ended
-- (issue #3077). A restore is one long request, and a reverse proxy in front of
-- Monize may close it before the restore commits; the row is the answer that
-- survives the lost response.
--
--   running    accepted and not finished; heartbeat_at moves while it works
--   committed  the restore transaction committed; result holds its counters
--   failed     the restore rolled back or never started; failure_reason says
--              which way: 'refused' (error_message is the refusal the request
--              would have answered with), 'abandoned' (the caller hung up
--              while it waited for a processing slot, so it never started),
--              'stalled' (its replica stopped beating) or 'error' (an
--              unexpected failure, not described)
--
-- One running restore per user, enforced by the partial unique index rather
-- than by a read before the insert, so two concurrent uploads cannot both
-- start. A replica that dies mid-restore rolls its transaction back and stops
-- beating; the service fails a running row whose heartbeat is stale, so the
-- index never locks the user out. Finished rows are purged after a day.
--
-- Direct RLS bucket (user_id, owner only): the uniform policy and the table's
-- own enable ship here, and the table joins direct_tables in
-- database/schema.sql.
--
-- Expand only: a new table nothing earlier reads. Idempotent: safe to run
-- repeatedly.

CREATE TABLE IF NOT EXISTS restore_runs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'running',
    result JSONB,
    failure_reason VARCHAR(20),
    error_message TEXT,
    heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT restore_runs_status_check
        CHECK (status IN ('running', 'committed', 'failed')),
    CONSTRAINT restore_runs_failure_reason_check
        CHECK (failure_reason IS NULL OR failure_reason IN ('refused', 'abandoned', 'stalled', 'error'))
);

CREATE INDEX IF NOT EXISTS idx_restore_runs_user_started
    ON restore_runs(user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_restore_runs_completed_at
    ON restore_runs(completed_at) WHERE completed_at IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_restore_runs_one_running_per_user
    ON restore_runs(user_id) WHERE status = 'running';

DROP TRIGGER IF EXISTS update_restore_runs_updated_at ON restore_runs;
CREATE TRIGGER update_restore_runs_updated_at
  BEFORE UPDATE ON restore_runs
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- Row-level security: the uniform Direct policy and the table's own enable.
-- ---------------------------------------------------------------------------
ALTER TABLE restore_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS restore_runs_isolation ON restore_runs;
CREATE POLICY restore_runs_isolation ON restore_runs
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));
