-- account_statements.statement_balance (20261218162002_account_documents_and_statements.sql)
-- is money in its account's currency, NUMERIC(24,8), so the decimal-places
-- lowering gate (INV-MONEY-001) must count it: without it a currency could be
-- lowered below the places a stored statement balance carries.
--
-- currency_min_decimal_places_in_use is redefined from its latest definition
-- (20261215003604_currency_references_retirement_plans.sql) with one more arm,
-- statement balances joined to their account's currency_code, the shape of the
-- other account-currency arms. Its comment names the new figure; the REVOKE
-- from PUBLIC is restated (CREATE OR REPLACE keeps the owner and grants, so it
-- is a no-op on a database that already has it). The body matches
-- database/schema.sql, and currency-references.spec.ts fails if an amount
-- column is left out.
--
-- Expand only: the function answers the same question over one more column.
-- Idempotent: safe to run repeatedly.

CREATE OR REPLACE FUNCTION currency_min_decimal_places_in_use(p_code VARCHAR)
RETURNS smallint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(MAX(scale(trim_scale(amounts.amount))), 0)::smallint
  FROM (
    SELECT t.amount AS amount
      FROM transactions t JOIN accounts a ON a.id = t.account_id
      WHERE a.currency_code = p_code
    UNION ALL SELECT t.original_amount
      FROM transactions t
      WHERE t.original_currency_code = p_code
    UNION ALL SELECT s.amount
      FROM transaction_splits s
      JOIN transactions t ON t.id = s.transaction_id
      JOIN accounts a ON a.id = t.account_id
      WHERE a.currency_code = p_code
    UNION ALL SELECT v.amount
      FROM accounts a
      CROSS JOIN LATERAL (VALUES
        (a.opening_balance), (a.current_balance), (a.credit_limit),
        (a.low_balance_threshold), (a.high_balance_threshold)
      ) AS v(amount)
      WHERE a.currency_code = p_code
    UNION ALL SELECT ast.statement_balance
      FROM account_statements ast JOIN accounts a ON a.id = ast.account_id
      WHERE a.currency_code = p_code
    UNION ALL SELECT st.amount
      FROM scheduled_transactions st JOIN accounts a ON a.id = st.account_id
      WHERE a.currency_code = p_code
    UNION ALL SELECT st.original_amount
      FROM scheduled_transactions st
      WHERE st.original_currency_code = p_code
    UNION ALL SELECT ss.amount
      FROM scheduled_transaction_splits ss
      JOIN scheduled_transactions st ON st.id = ss.scheduled_transaction_id
      JOIN accounts a ON a.id = st.account_id
      WHERE a.currency_code = p_code
    UNION ALL SELECT so.amount
      FROM scheduled_transaction_overrides so
      JOIN scheduled_transactions st ON st.id = so.scheduled_transaction_id
      JOIN accounts a ON a.id = st.account_id
      WHERE a.currency_code = p_code
    UNION ALL SELECT rly.amount
      FROM retirement_plan_limit_years rly
      JOIN retirement_plan_limits rl ON rl.id = rly.limit_id
      JOIN retirement_plans rp ON rp.id = rl.plan_id
      WHERE rp.currency_code = p_code
  ) AS amounts
$$;

COMMENT ON FUNCTION currency_min_decimal_places_in_use(VARCHAR) IS
  'The smallest number of decimal places (0..8) that every stored amount in '
  'currency p_code fits without losing a digit, across every user: '
  'transactions, their splits, account balances and thresholds, account '
  'statement balances, scheduled transactions, their splits and overrides, '
  'and retirement plan limit figures. 0 when nothing is stored. '
  'SECURITY DEFINER so the answer is global rather than the calling tenant''s '
  'view of it; the decimal-places lowering gate (INV-MONEY-001) runs it in '
  'its transaction after locking the currency row. Held to the referencing '
  'columns by currency-references.spec.ts.';

REVOKE ALL ON FUNCTION currency_min_decimal_places_in_use(VARCHAR) FROM PUBLIC;
