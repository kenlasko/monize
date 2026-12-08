-- `superannuation_settings.currency_code` references currencies(code)
-- (migration 20261206225249_superannuation), so the global liveness gate
-- (`currency_code_in_use_globally`), the kind-change gate
-- (`currency_code_referenced_by_data`), the first-price-symbol gate
-- (`currency_code_used_by_other_users`) and the per-user data list
-- (`currency_codes_referenced_by_user_data`, from which
-- `currency_codes_referenced_by_user` derives) are redefined to consult it.
-- `CREATE OR REPLACE` is idempotent and keeps each function's comment and
-- grants; the bodies match database/schema.sql, and
-- currency-references.spec.ts fails if the two disagree.
--
-- Expand only: four functions that answer the same question over one more
-- column.

CREATE OR REPLACE FUNCTION currency_code_in_use_globally(p_code VARCHAR)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM shared_groups WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM shared_entries WHERE original_currency_code = p_code
    UNION ALL
    SELECT 1 FROM user_currency_preferences WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM exchange_rates
      WHERE from_currency = p_code OR to_currency = p_code
    UNION ALL SELECT 1 FROM exchange_rate_coverage
      WHERE from_currency = p_code OR to_currency = p_code
    UNION ALL SELECT 1 FROM accounts WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM transactions
      WHERE currency_code = p_code OR original_currency_code = p_code
    UNION ALL SELECT 1 FROM securities WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM bond_programs WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM bond_instruments WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM scheduled_transactions
      WHERE currency_code = p_code OR original_currency_code = p_code
    UNION ALL SELECT 1 FROM budgets WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM warranties WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM superannuation_settings WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM user_preferences WHERE default_currency = p_code
  )
$$;

CREATE OR REPLACE FUNCTION currency_code_referenced_by_data(p_code VARCHAR)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM shared_groups WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM shared_entries WHERE original_currency_code = p_code
    UNION ALL SELECT 1 FROM exchange_rates
      WHERE from_currency = p_code OR to_currency = p_code
    UNION ALL SELECT 1 FROM exchange_rate_coverage
      WHERE from_currency = p_code OR to_currency = p_code
    UNION ALL SELECT 1 FROM accounts WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM transactions
      WHERE currency_code = p_code OR original_currency_code = p_code
    UNION ALL SELECT 1 FROM securities WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM bond_programs WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM bond_instruments WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM scheduled_transactions
      WHERE currency_code = p_code OR original_currency_code = p_code
    UNION ALL SELECT 1 FROM budgets WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM warranties WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM superannuation_settings WHERE currency_code = p_code
    UNION ALL SELECT 1 FROM user_preferences WHERE default_currency = p_code
  )
$$;

CREATE OR REPLACE FUNCTION currency_code_used_by_other_users(p_code VARCHAR, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM user_currency_preferences
      WHERE currency_code = p_code AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM user_preferences
      WHERE default_currency = p_code AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM accounts
      WHERE currency_code = p_code AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM transactions
      WHERE (currency_code = p_code OR original_currency_code = p_code)
        AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM securities
      WHERE currency_code = p_code AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM scheduled_transactions
      WHERE (currency_code = p_code OR original_currency_code = p_code)
        AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM budgets
      WHERE currency_code = p_code AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM warranties
      WHERE currency_code = p_code AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM superannuation_settings
      WHERE currency_code = p_code AND user_id <> p_user_id
    UNION ALL SELECT 1 FROM shared_groups g
      WHERE g.currency_code = p_code
        AND (g.owner_user_id <> p_user_id OR EXISTS (
          SELECT 1 FROM shared_memberships m
           WHERE m.group_id = g.id AND m.revoked_at IS NULL
             AND m.user_id IS DISTINCT FROM p_user_id))
    UNION ALL SELECT 1 FROM shared_entries e
      JOIN shared_groups g ON g.id = e.group_id
      WHERE e.original_currency_code = p_code
        AND (g.owner_user_id <> p_user_id OR EXISTS (
          SELECT 1 FROM shared_memberships m
           WHERE m.group_id = g.id AND m.revoked_at IS NULL
             AND m.user_id IS DISTINCT FROM p_user_id))
  )
$$;

CREATE OR REPLACE FUNCTION currency_codes_referenced_by_user_data(p_user_id uuid)
RETURNS SETOF varchar
LANGUAGE sql
STABLE
AS $$
  SELECT code FROM (
    SELECT currency_code AS code FROM shared_groups WHERE id IN (SELECT g.id FROM shared_groups g WHERE g.owner_user_id = p_user_id OR EXISTS (SELECT 1 FROM shared_memberships m WHERE m.group_id = g.id AND m.user_id = p_user_id AND m.revoked_at IS NULL))
    UNION SELECT original_currency_code FROM shared_entries WHERE group_id IN (SELECT g.id FROM shared_groups g WHERE g.owner_user_id = p_user_id OR EXISTS (SELECT 1 FROM shared_memberships m WHERE m.group_id = g.id AND m.user_id = p_user_id AND m.revoked_at IS NULL))
    UNION SELECT default_currency AS code FROM user_preferences WHERE user_id = p_user_id
    UNION SELECT currency_code FROM accounts WHERE user_id = p_user_id
    UNION SELECT currency_code FROM transactions WHERE user_id = p_user_id
    UNION SELECT original_currency_code FROM transactions WHERE user_id = p_user_id
    UNION SELECT currency_code FROM securities WHERE user_id = p_user_id
    UNION SELECT currency_code FROM scheduled_transactions WHERE user_id = p_user_id
    UNION SELECT original_currency_code FROM scheduled_transactions WHERE user_id = p_user_id
    UNION SELECT currency_code FROM budgets WHERE user_id = p_user_id
    UNION SELECT currency_code FROM warranties WHERE user_id = p_user_id
    UNION SELECT currency_code FROM superannuation_settings WHERE user_id = p_user_id
  ) referenced
  WHERE code IS NOT NULL
$$;
