-- Recalculating a closed budget period when its month's transactions change
-- (issue #3499; docs/specs/budget-closed-period-recalculation.md, INV-BUDGET-009).
--
-- 1. budget_periods.close_settings: the budget's settings as a period was closed
--    with them, so a later recalculation changes only what the transaction does.
--    NULL while open and for a period closed before this migration.
-- 2. budget_ledger_changes: the months whose ledger changed since the last
--    recalculation, one row per month and transaction.
-- 3. Statement triggers on the four tables a budget actual is read from, which
--    write those rows in the transaction that makes the change.
--
-- Expand only: a nullable column and a new table, with its policy and its own
-- enable (database/CLAUDE.md, row-level security rule 1). Nothing is marked
-- here, so no closed period moves at the upgrade.

ALTER TABLE budget_periods ADD COLUMN IF NOT EXISTS close_settings JSONB;

-- The months whose ledger changed since a person's closed budget periods were
-- last recalculated (docs/specs/budget-closed-period-recalculation.md).
-- Insert-only for the writers, and with no unique index on purpose: a writer
-- never waits for another one, nor for the recalculation that deletes the rows.
CREATE TABLE IF NOT EXISTS budget_ledger_changes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    month DATE NOT NULL, -- the first day of the month
    txid BIGINT NOT NULL DEFAULT txid_current(), -- the transaction that changed it, so it marks a month once
    rates_seen BIGINT -- NULL: to recalculate. Else recalculated while an exchange rate was missing, with this many stored for the month; due again once that number changes
);

CREATE INDEX IF NOT EXISTS idx_budget_ledger_changes_user_month
    ON budget_ledger_changes(user_id, month);

ALTER TABLE budget_ledger_changes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS budget_ledger_changes_isolation ON budget_ledger_changes;
CREATE POLICY budget_ledger_changes_isolation ON budget_ledger_changes
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

-- Marks each (person, month) pair, both arrays read in step. Only for a person
-- with a budget period over the month, and only once per transaction: a mark of
-- ANOTHER transaction never stands in for this one's, because a recalculation
-- may be deleting it while this change is still uncommitted.
--
-- SECURITY DEFINER with a pinned search_path: the row's owner is not always the
-- caller (a cross-owner transfer), and neither the periods nor the insert may
-- depend on the caller's RLS scope. The join on users keeps an account erasure's
-- cascade from marking a person who is already gone.
CREATE OR REPLACE FUNCTION mark_budget_ledger_changes(p_user_ids uuid[], p_months date[])
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    -- migration-lint-disable-next-line insert-without-on-conflict: inside a function body, runs per ledger change and never at migration time
    INSERT INTO budget_ledger_changes (user_id, month)
    SELECT DISTINCT c.user_id, c.month
      FROM unnest(p_user_ids, p_months) AS c(user_id, month)
      JOIN users u ON u.id = c.user_id
     WHERE EXISTS (
               SELECT 1
                 FROM budget_periods p
                 JOIN budgets b ON b.id = p.budget_id
                WHERE b.user_id = c.user_id
                  AND p.period_start < (c.month + INTERVAL '1 month')
                  AND p.period_end >= c.month)
       AND NOT EXISTS (
               SELECT 1
                 FROM budget_ledger_changes q
                WHERE q.user_id = c.user_id
                  AND q.month = c.month
                  AND q.txid = txid_current());
$$;

REVOKE ALL ON FUNCTION mark_budget_ledger_changes(uuid[], date[]) FROM PUBLIC;

-- transactions. An update marks only when a column a budget actual reads
-- changed. A transfer leg is read through its partner (account and amount), so
-- a changed leg marks the partner's month as well: the row it links to, and the
-- rows that link to it (a split parent's legs name it, and it names none).
--
-- EXECUTE, here and in the three below: a plain statement's plan is kept for the
-- connection, and a join of the two row sets planned for a one-row update is a
-- nested loop that takes minutes on a bulk one.
CREATE OR REPLACE FUNCTION mark_budget_months_of_transactions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_users uuid[];
    v_months date[];
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT array_agg(x.user_id), array_agg(x.month) INTO v_users, v_months
          FROM (SELECT DISTINCT n.user_id, date_trunc('month', n.transaction_date)::date AS month
                  FROM new_rows n) x;
    ELSIF TG_OP = 'DELETE' THEN
        SELECT array_agg(x.user_id), array_agg(x.month) INTO v_users, v_months
          FROM (SELECT DISTINCT o.user_id, date_trunc('month', o.transaction_date)::date AS month
                  FROM old_rows o) x;
    ELSE
        EXECUTE $changed$
        WITH changed AS (
            SELECT n.id, o.user_id AS old_user, n.user_id AS new_user,
                   o.transaction_date AS old_date, n.transaction_date AS new_date,
                   o.linked_transaction_id AS old_link, n.linked_transaction_id AS new_link
              FROM old_rows o
              JOIN new_rows n ON n.id = o.id
             WHERE (o.user_id, o.account_id, o.transaction_date, o.category_id,
                    o.amount, o.currency_code, o.exchange_rate,
                    o.original_currency_code, o.original_amount, o.is_split,
                    o.is_transfer, o.linked_transaction_id, o.amount_is_provisional,
                    o.status = 'VOID')
                   IS DISTINCT FROM
                   (n.user_id, n.account_id, n.transaction_date, n.category_id,
                    n.amount, n.currency_code, n.exchange_rate,
                    n.original_currency_code, n.original_amount, n.is_split,
                    n.is_transfer, n.linked_transaction_id, n.amount_is_provisional,
                    n.status = 'VOID')
        )
        SELECT array_agg(x.user_id), array_agg(x.month)
          FROM (SELECT c.old_user AS user_id, date_trunc('month', c.old_date)::date AS month FROM changed c
                UNION
                SELECT c.new_user, date_trunc('month', c.new_date)::date FROM changed c
                UNION
                SELECT l.user_id, date_trunc('month', l.transaction_date)::date
                  FROM changed c JOIN transactions l ON l.id IN (c.old_link, c.new_link)
                UNION
                SELECT l.user_id, date_trunc('month', l.transaction_date)::date
                  FROM changed c JOIN transactions l ON l.linked_transaction_id = c.id) x
        $changed$ INTO v_users, v_months;
    END IF;
    IF v_users IS NOT NULL THEN
        PERFORM mark_budget_ledger_changes(v_users, v_months);
    END IF;
    RETURN NULL;
END;
$$;

-- transaction_splits: a line's month is its parent's. A parent deleted with its
-- lines is marked by its own trigger.
CREATE OR REPLACE FUNCTION mark_budget_months_of_splits() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_parents uuid[];
    v_users uuid[];
    v_months date[];
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT array_agg(DISTINCT n.transaction_id) INTO v_parents FROM new_rows n;
    ELSIF TG_OP = 'DELETE' THEN
        SELECT array_agg(DISTINCT o.transaction_id) INTO v_parents FROM old_rows o;
    ELSE
        EXECUTE $changed$
        SELECT array_agg(DISTINCT p.id)
          FROM old_rows o
          JOIN new_rows n ON n.id = o.id
         CROSS JOIN LATERAL (VALUES (o.transaction_id), (n.transaction_id)) AS p(id)
         WHERE (o.transaction_id, o.kind, o.category_id, o.transfer_account_id,
                o.linked_transaction_id, o.amount)
               IS DISTINCT FROM
               (n.transaction_id, n.kind, n.category_id, n.transfer_account_id,
                n.linked_transaction_id, n.amount)
        $changed$ INTO v_parents;
    END IF;
    IF v_parents IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT array_agg(x.user_id), array_agg(x.month) INTO v_users, v_months
      FROM (SELECT DISTINCT t.user_id, date_trunc('month', t.transaction_date)::date AS month
              FROM transactions t WHERE t.id = ANY(v_parents)) x;
    IF v_users IS NOT NULL THEN
        PERFORM mark_budget_ledger_changes(v_users, v_months);
    END IF;
    RETURN NULL;
END;
$$;

-- investment_transactions: a distribution's income and every charge line reach
-- a budget through the row, and a row decides whether its cash leg is counted.
CREATE OR REPLACE FUNCTION mark_budget_months_of_investments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_users uuid[];
    v_months date[];
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT array_agg(x.user_id), array_agg(x.month) INTO v_users, v_months
          FROM (SELECT DISTINCT n.user_id, date_trunc('month', n.transaction_date)::date AS month
                  FROM new_rows n) x;
    ELSIF TG_OP = 'DELETE' THEN
        SELECT array_agg(x.user_id), array_agg(x.month) INTO v_users, v_months
          FROM (SELECT DISTINCT o.user_id, date_trunc('month', o.transaction_date)::date AS month
                  FROM old_rows o) x;
    ELSE
        EXECUTE $changed$
        SELECT array_agg(x.user_id), array_agg(x.month)
          FROM (SELECT DISTINCT d.user_id, date_trunc('month', d.day)::date AS month
                  FROM old_rows o
                  JOIN new_rows n ON n.id = o.id
                 CROSS JOIN LATERAL (VALUES (o.user_id, o.transaction_date),
                                            (n.user_id, n.transaction_date)) AS d(user_id, day)
                 WHERE (o.user_id, o.account_id, o.transaction_id, o.transaction_split_id,
                        o.linked_transaction_id, o.security_id, o.action, o.transaction_date,
                        o.quantity, o.price, o.commission, o.total_amount, o.exchange_rate,
                        o.income_category_id, o.status = 'VOID')
                       IS DISTINCT FROM
                       (n.user_id, n.account_id, n.transaction_id, n.transaction_split_id,
                        n.linked_transaction_id, n.security_id, n.action, n.transaction_date,
                        n.quantity, n.price, n.commission, n.total_amount, n.exchange_rate,
                        n.income_category_id, n.status = 'VOID')) x
        $changed$ INTO v_users, v_months;
    END IF;
    IF v_users IS NOT NULL THEN
        PERFORM mark_budget_ledger_changes(v_users, v_months);
    END IF;
    RETURN NULL;
END;
$$;

-- investment_transaction_charges: a line's month is its row's.
CREATE OR REPLACE FUNCTION mark_budget_months_of_charges() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_parents uuid[];
    v_users uuid[];
    v_months date[];
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT array_agg(DISTINCT n.investment_transaction_id) INTO v_parents FROM new_rows n;
    ELSIF TG_OP = 'DELETE' THEN
        SELECT array_agg(DISTINCT o.investment_transaction_id) INTO v_parents FROM old_rows o;
    ELSE
        EXECUTE $changed$
        SELECT array_agg(DISTINCT p.id)
          FROM old_rows o
          JOIN new_rows n ON n.id = o.id
         CROSS JOIN LATERAL (VALUES (o.investment_transaction_id), (n.investment_transaction_id)) AS p(id)
         WHERE (o.investment_transaction_id, o.category_id, o.amount)
               IS DISTINCT FROM
               (n.investment_transaction_id, n.category_id, n.amount)
        $changed$ INTO v_parents;
    END IF;
    IF v_parents IS NULL THEN
        RETURN NULL;
    END IF;
    -- Every status, includes VOID rows: a mark says "read this month again", not what counts in it.
    SELECT array_agg(x.user_id), array_agg(x.month) INTO v_users, v_months
      FROM (SELECT DISTINCT it.user_id, date_trunc('month', it.transaction_date)::date AS month
              FROM investment_transactions it WHERE it.id = ANY(v_parents)) x;
    IF v_users IS NOT NULL THEN
        PERFORM mark_budget_ledger_changes(v_users, v_months);
    END IF;
    RETURN NULL;
END;
$$;

-- One trigger per event: a trigger with a transition table takes only one.
DROP TRIGGER IF EXISTS trg_transactions_budget_months_insert ON transactions;
CREATE TRIGGER trg_transactions_budget_months_insert
    AFTER INSERT ON transactions
    REFERENCING NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_transactions();

DROP TRIGGER IF EXISTS trg_transactions_budget_months_update ON transactions;
CREATE TRIGGER trg_transactions_budget_months_update
    AFTER UPDATE ON transactions
    REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_transactions();

DROP TRIGGER IF EXISTS trg_transactions_budget_months_delete ON transactions;
CREATE TRIGGER trg_transactions_budget_months_delete
    AFTER DELETE ON transactions
    REFERENCING OLD TABLE AS old_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_transactions();

DROP TRIGGER IF EXISTS trg_transaction_splits_budget_months_insert ON transaction_splits;
CREATE TRIGGER trg_transaction_splits_budget_months_insert
    AFTER INSERT ON transaction_splits
    REFERENCING NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_splits();

DROP TRIGGER IF EXISTS trg_transaction_splits_budget_months_update ON transaction_splits;
CREATE TRIGGER trg_transaction_splits_budget_months_update
    AFTER UPDATE ON transaction_splits
    REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_splits();

DROP TRIGGER IF EXISTS trg_transaction_splits_budget_months_delete ON transaction_splits;
CREATE TRIGGER trg_transaction_splits_budget_months_delete
    AFTER DELETE ON transaction_splits
    REFERENCING OLD TABLE AS old_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_splits();

DROP TRIGGER IF EXISTS trg_investment_transactions_budget_months_insert ON investment_transactions;
CREATE TRIGGER trg_investment_transactions_budget_months_insert
    AFTER INSERT ON investment_transactions
    REFERENCING NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_investments();

DROP TRIGGER IF EXISTS trg_investment_transactions_budget_months_update ON investment_transactions;
CREATE TRIGGER trg_investment_transactions_budget_months_update
    AFTER UPDATE ON investment_transactions
    REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_investments();

DROP TRIGGER IF EXISTS trg_investment_transactions_budget_months_delete ON investment_transactions;
CREATE TRIGGER trg_investment_transactions_budget_months_delete
    AFTER DELETE ON investment_transactions
    REFERENCING OLD TABLE AS old_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_investments();

DROP TRIGGER IF EXISTS trg_investment_transaction_charges_budget_months_insert ON investment_transaction_charges;
CREATE TRIGGER trg_investment_transaction_charges_budget_months_insert
    AFTER INSERT ON investment_transaction_charges
    REFERENCING NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_charges();

DROP TRIGGER IF EXISTS trg_investment_transaction_charges_budget_months_update ON investment_transaction_charges;
CREATE TRIGGER trg_investment_transaction_charges_budget_months_update
    AFTER UPDATE ON investment_transaction_charges
    REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_charges();

DROP TRIGGER IF EXISTS trg_investment_transaction_charges_budget_months_delete ON investment_transaction_charges;
CREATE TRIGGER trg_investment_transaction_charges_budget_months_delete
    AFTER DELETE ON investment_transaction_charges
    REFERENCING OLD TABLE AS old_rows
    FOR EACH STATEMENT EXECUTE FUNCTION mark_budget_months_of_charges();
