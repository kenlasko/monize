-- Deleted transactions audit (issue #777, level 1; docs/specs/deleted-transactions-audit.md).
--
-- Every row removed from `transactions` writes one `deleted_transactions` row in
-- the same database transaction, by a BEFORE DELETE trigger: more than twenty
-- code paths delete transaction rows and one trigger covers every one of them,
-- and any future path. BEFORE, so the row's splits, payee and category are still
-- readable for the snapshot. An AFTER INSERT trigger stamps `restored_at` on the
-- newest unrestored record when an undo re-inserts a row under its old id.
--
-- Both functions are SECURITY DEFINER with a fixed search_path: the insert must
-- not depend on the caller's RLS scope (a cross-owner transfer delete runs under
-- the system context). The capture is skipped when `app.skip_delete_audit` is
-- 'on' (set locally by the backup restore wipe, the "delete my data" reset and
-- account erasure). `deleted_by` comes from `app.audit_actor_id` and `deleted_via`
-- from `app.request_source`, both set together by withScopedDb in every RLS mode
-- for a context that names a source. Each may be unset and then reads NULL
-- ("unknown"). The restore marker only matches the new row's own owner.

CREATE TABLE IF NOT EXISTS deleted_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    transaction_id UUID NOT NULL, -- the deleted row's id; no FK, the row is gone
    account_id UUID, -- no FK, the account may be deleted later
    account_name VARCHAR,
    transaction_date DATE NOT NULL,
    amount NUMERIC(24, 8) NOT NULL,
    currency_code VARCHAR(3) NOT NULL,
    payee_name VARCHAR,
    category_name VARCHAR,
    description TEXT,
    is_transfer BOOLEAN NOT NULL,
    snapshot JSONB NOT NULL, -- to_jsonb(OLD) plus "splits"
    deleted_by UUID, -- the authenticated user (a delegate's own id); NULL when unknown
    deleted_by_kind VARCHAR(10), -- 'self' | 'delegate' | 'other', decided at capture; NULL when deleted_by is
    deleted_via VARCHAR(20), -- request source; NULL when unknown
    deleted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    restored_at TIMESTAMPTZ,
    superseded_by UUID, -- the row that replaced this one in the same operation (no FK); NULL for a real deletion
    CONSTRAINT ck_deleted_transactions_kind
        CHECK (deleted_by_kind IN ('self', 'delegate', 'other')),
    CONSTRAINT ck_deleted_transactions_via
        CHECK (deleted_via IN ('app', 'api', 'mcp', 'assistant', 'import', 'bank_sync', 'system'))
);

CREATE INDEX IF NOT EXISTS idx_deleted_transactions_user_deleted
    ON deleted_transactions(user_id, deleted_at DESC);
CREATE INDEX IF NOT EXISTS idx_deleted_transactions_transaction
    ON deleted_transactions(transaction_id);

CREATE OR REPLACE FUNCTION capture_deleted_transaction() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_account_name VARCHAR;
    v_payee_name VARCHAR;
    v_category_name VARCHAR;
    v_splits JSONB;
    v_actor UUID;
    v_kind VARCHAR;
BEGIN
    IF current_setting('app.skip_delete_audit', true) = 'on' THEN
        RETURN OLD;
    END IF;

    SELECT a.name INTO v_account_name FROM accounts a WHERE a.id = OLD.account_id;
    SELECT p.name INTO v_payee_name FROM payees p WHERE p.id = OLD.payee_id;
    SELECT c.name INTO v_category_name FROM categories c WHERE c.id = OLD.category_id;
    SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.created_at, s.id), '[]'::jsonb)
      INTO v_splits
      FROM transaction_splits s
     WHERE s.transaction_id = OLD.id;

    -- The author's relation to the owner is decided now: a delegation row is
    -- hard-deleted on revoke, so it cannot be worked out later.
    v_actor := NULLIF(current_setting('app.audit_actor_id', true), '')::uuid;
    v_kind := CASE
        WHEN v_actor IS NULL THEN NULL
        WHEN v_actor = OLD.user_id THEN 'self'
        WHEN EXISTS (SELECT 1 FROM account_delegates ad
                      WHERE ad.owner_user_id = OLD.user_id
                        AND ad.delegate_user_id = v_actor) THEN 'delegate'
        ELSE 'other'
    END;

    -- migration-lint-disable-next-line insert-without-on-conflict: inside a trigger function body, runs per delete and never at migration time
    INSERT INTO deleted_transactions (
        user_id, transaction_id, account_id, account_name, transaction_date,
        amount, currency_code, payee_name, category_name, description,
        is_transfer, snapshot, deleted_by, deleted_by_kind, deleted_via
    ) VALUES (
        OLD.user_id, OLD.id, OLD.account_id, v_account_name, OLD.transaction_date,
        OLD.amount, OLD.currency_code, COALESCE(v_payee_name, OLD.payee_name),
        v_category_name, OLD.description, COALESCE(OLD.is_transfer, false),
        to_jsonb(OLD) || jsonb_build_object('splits', v_splits),
        v_actor,
        v_kind,
        NULLIF(current_setting('app.request_source', true), '')
    );
    RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION mark_deleted_transaction_restored() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    UPDATE deleted_transactions
       SET restored_at = now()
     WHERE id = (
        SELECT d.id
          FROM deleted_transactions d
         WHERE d.transaction_id = NEW.id AND d.user_id = NEW.user_id
           AND d.restored_at IS NULL
         ORDER BY d.deleted_at DESC
         LIMIT 1
     );
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_capture_deleted_transaction ON transactions;
CREATE TRIGGER trg_capture_deleted_transaction
    BEFORE DELETE ON transactions
    FOR EACH ROW EXECUTE FUNCTION capture_deleted_transaction();

DROP TRIGGER IF EXISTS trg_mark_deleted_transaction_restored ON transactions;
CREATE TRIGGER trg_mark_deleted_transaction_restored
    AFTER INSERT ON transactions
    FOR EACH ROW EXECUTE FUNCTION mark_deleted_transaction_restored();

ALTER TABLE deleted_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS deleted_transactions_isolation ON deleted_transactions;
CREATE POLICY deleted_transactions_isolation ON deleted_transactions
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));
