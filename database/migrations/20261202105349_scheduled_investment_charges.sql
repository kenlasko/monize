-- Charge lines and the income category of a scheduled investment trade
-- (docs/specs/investment-charges.md sections 2.4 and 11.5, issue #2660, the
-- sixth phase of #2481).
--
-- 1. scheduled_investment_charges: the template fees and taxes a scheduled
--    trade posts, each a kind, an amount, an optional expense category and an
--    optional memo, owned by its schedule and, for an investment line of a
--    scheduled split, also by that split line. With its RLS policy and its own
--    ENABLE.
-- 2. scheduled_transactions.investment_income_category_id and
--    scheduled_transaction_splits.investment_income_category_id: the one
--    category a scheduled distribution's gross is reported under once posted.
-- 3. category_type_fits_investment (INV-CHARGE-004) on the three new holders:
--    a template line takes an Expense category and a scheduled distribution an
--    Income one, and a category a schedule holds that way cannot change its
--    type (category_held_as_investment_charge / _income, read by
--    categories_sync_type).
-- 4. The schedules written before this (spec 11.5). A migration does not
--    change what a schedule posts:
--      * a single BUY, SELL or REINVEST schedule with a commission gets one
--        FEE template line of it, so it posts the same commission as before;
--      * a single cash distribution schedule with a commission has it set to
--        0 and gets no line: posting never applied it to the posted row, and
--        a line would now lower every future deposit.
--    The same rule for a scheduled split line ran in
--    20261201213205_investment_charges.sql (backfill_investment_charge_lines,
--    5b). A trade's commission on a scheduled split line stays the line's one
--    figure: the split line states its charges when the embedded split line
--    does (spec 7.4), and it posts that commission as one FEE line by the
--    legacy rule of 7.2 until then.
--
-- investment_commission stays on both schedule tables and equals the sum of the
-- template lines, kept by the one writer that writes either
-- (backend/src/scheduled-transactions/scheduled-investment-charges.ts). No
-- database check holds it yet: the posted row is checked at its own commit
-- (INV-CHARGE-001), and posting reads the template's lines, not the figure.
--
-- Rollout: expand only. A pod of the previous release keeps writing
-- investment_commission without a line; this release reads a schedule with a
-- commission and no line as one FEE line (the legacy rule of spec 7.2), so
-- what it posts is what the previous release posted.
--
-- Idempotent: safe to run multiple times.

-- 1. The template lines --------------------------------------------------------

CREATE TABLE IF NOT EXISTS scheduled_investment_charges (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scheduled_transaction_id UUID NOT NULL REFERENCES scheduled_transactions(id) ON DELETE CASCADE,
    -- Set for an investment line of a scheduled split; NULL for the schedule's own trade.
    scheduled_transaction_split_id UUID REFERENCES scheduled_transaction_splits(id) ON DELETE CASCADE,
    kind VARCHAR(10) NOT NULL,
    -- In the security's currency, the unit investment_commission is in.
    amount NUMERIC(24,8) NOT NULL,
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    memo VARCHAR(255),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_scheduled_investment_charges_kind CHECK (kind IN ('FEE', 'TAX')),
    CONSTRAINT chk_scheduled_investment_charges_amount CHECK (amount >= 0)
);

CREATE INDEX IF NOT EXISTS idx_scheduled_investment_charges_scheduled
    ON scheduled_investment_charges(scheduled_transaction_id);
CREATE INDEX IF NOT EXISTS idx_scheduled_investment_charges_split
    ON scheduled_investment_charges(scheduled_transaction_split_id)
    WHERE scheduled_transaction_split_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_scheduled_investment_charges_user
    ON scheduled_investment_charges(user_id);
CREATE INDEX IF NOT EXISTS idx_scheduled_investment_charges_category
    ON scheduled_investment_charges(category_id);

DROP TRIGGER IF EXISTS update_scheduled_investment_charges_updated_at ON scheduled_investment_charges;
CREATE TRIGGER update_scheduled_investment_charges_updated_at
  BEFORE UPDATE ON scheduled_investment_charges
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE scheduled_investment_charges ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS scheduled_investment_charges_isolation ON scheduled_investment_charges;
CREATE POLICY scheduled_investment_charges_isolation ON scheduled_investment_charges
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

-- 2. The income category -------------------------------------------------------

ALTER TABLE scheduled_transactions
    ADD COLUMN IF NOT EXISTS investment_income_category_id UUID REFERENCES categories(id) ON DELETE SET NULL;

ALTER TABLE scheduled_transaction_splits
    ADD COLUMN IF NOT EXISTS investment_income_category_id UUID REFERENCES categories(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_scheduled_transactions_inv_income_category
    ON scheduled_transactions(investment_income_category_id)
    WHERE investment_income_category_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_scheduled_transaction_splits_inv_income_category
    ON scheduled_transaction_splits(investment_income_category_id)
    WHERE investment_income_category_id IS NOT NULL;

-- 3. The category type rule ----------------------------------------------------

-- A template line takes an Expense category: the function the posted line's
-- trigger calls, which reads NEW.category_id.
DROP TRIGGER IF EXISTS trg_scheduled_investment_charges_category_type_insert ON scheduled_investment_charges;
CREATE TRIGGER trg_scheduled_investment_charges_category_type_insert
    BEFORE INSERT ON scheduled_investment_charges
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL)
    EXECUTE FUNCTION require_expense_category_on_investment_charge();

DROP TRIGGER IF EXISTS trg_scheduled_investment_charges_category_type_update ON scheduled_investment_charges;
CREATE TRIGGER trg_scheduled_investment_charges_category_type_update
    BEFORE UPDATE OF category_id ON scheduled_investment_charges
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL
        AND OLD.category_id IS DISTINCT FROM NEW.category_id)
    EXECUTE FUNCTION require_expense_category_on_investment_charge();

-- A scheduled distribution takes an Income category; the column is named
-- investment_income_category_id on both schedule tables.
CREATE OR REPLACE FUNCTION require_income_category_on_scheduled_investment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM assert_category_has_type(NEW.investment_income_category_id, 'income', TG_TABLE_NAME::text);
    RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION require_income_category_on_scheduled_investment() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_scheduled_investment_income_category_type_insert ON scheduled_transactions;
CREATE TRIGGER trg_scheduled_investment_income_category_type_insert
    BEFORE INSERT ON scheduled_transactions
    FOR EACH ROW WHEN (NEW.investment_income_category_id IS NOT NULL)
    EXECUTE FUNCTION require_income_category_on_scheduled_investment();

DROP TRIGGER IF EXISTS trg_scheduled_investment_income_category_type_update ON scheduled_transactions;
CREATE TRIGGER trg_scheduled_investment_income_category_type_update
    BEFORE UPDATE OF investment_income_category_id ON scheduled_transactions
    FOR EACH ROW WHEN (NEW.investment_income_category_id IS NOT NULL
        AND OLD.investment_income_category_id IS DISTINCT FROM NEW.investment_income_category_id)
    EXECUTE FUNCTION require_income_category_on_scheduled_investment();

DROP TRIGGER IF EXISTS trg_scheduled_split_investment_income_category_type_insert ON scheduled_transaction_splits;
CREATE TRIGGER trg_scheduled_split_investment_income_category_type_insert
    BEFORE INSERT ON scheduled_transaction_splits
    FOR EACH ROW WHEN (NEW.investment_income_category_id IS NOT NULL)
    EXECUTE FUNCTION require_income_category_on_scheduled_investment();

DROP TRIGGER IF EXISTS trg_scheduled_split_investment_income_category_type_update ON scheduled_transaction_splits;
CREATE TRIGGER trg_scheduled_split_investment_income_category_type_update
    BEFORE UPDATE OF investment_income_category_id ON scheduled_transaction_splits
    FOR EACH ROW WHEN (NEW.investment_income_category_id IS NOT NULL
        AND OLD.investment_income_category_id IS DISTINCT FROM NEW.investment_income_category_id)
    EXECUTE FUNCTION require_income_category_on_scheduled_investment();

-- A category a schedule holds is held: the two questions a type change asks
-- (categories_sync_type) now read the schedule tables too.
CREATE OR REPLACE FUNCTION category_held_as_investment_charge(p_category_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM investment_transaction_charges WHERE category_id = p_category_id
  ) OR EXISTS (
    SELECT 1 FROM scheduled_investment_charges WHERE category_id = p_category_id
  );
$$;

REVOKE ALL ON FUNCTION category_held_as_investment_charge(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION category_held_as_investment_income(p_category_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM investment_transactions WHERE income_category_id = p_category_id
  ) OR EXISTS (
    SELECT 1 FROM scheduled_transactions WHERE investment_income_category_id = p_category_id
  ) OR EXISTS (
    SELECT 1 FROM scheduled_transaction_splits WHERE investment_income_category_id = p_category_id
  );
$$;

REVOKE ALL ON FUNCTION category_held_as_investment_income(uuid) FROM PUBLIC;

-- 4. Schedules written before this ---------------------------------------------

-- A function because two callers need the one rule: this migration, for every
-- schedule the database holds (p_user_id NULL), and a restore of a backup
-- written before the table existed, for the schedules it has just inserted for
-- one user (backend/src/backup/restore-legacy-normalizations.ts).
-- SECURITY INVOKER: a restore reaches only the rows its own scope owns.
CREATE OR REPLACE FUNCTION backfill_scheduled_investment_charge_lines(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    -- 4a. A trade's commission becomes its one FEE template line, so the
    -- schedule posts the commission it posted before. A schedule that already
    -- owns a line is skipped, so a second run writes nothing.
    INSERT INTO scheduled_investment_charges
        (user_id, scheduled_transaction_id, kind, amount, sort_order)
    SELECT st.user_id, st.id, 'FEE', st.investment_commission, 0
      FROM scheduled_transactions st
     WHERE st.is_investment = true
       AND (p_user_id IS NULL OR st.user_id = p_user_id)
       AND COALESCE(st.investment_commission, 0) > 0
       AND st.investment_action IN ('BUY', 'SELL', 'REDEEM', 'REINVEST', 'REINVEST_INTEREST',
                                    'REINVEST_CAPITAL_GAIN_SHORT', 'REINVEST_CAPITAL_GAIN_LONG')
       AND NOT EXISTS (
           SELECT 1 FROM scheduled_investment_charges c
            WHERE c.scheduled_transaction_id = st.id
              AND c.scheduled_transaction_split_id IS NULL)
    -- Idempotent by the NOT EXISTS above; the clause is the one the migration
    -- lint asks every INSERT for.
    ON CONFLICT DO NOTHING;

    -- 4b. A cash distribution's commission was never passed to the posted row:
    -- the schedule's total was the deposit. Kept, it would now be a charge
    -- taken off every future deposit, so it is cleared and gets no line.
    UPDATE scheduled_transactions st
       SET investment_commission = 0
     WHERE st.is_investment = true
       AND (p_user_id IS NULL OR st.user_id = p_user_id)
       AND COALESCE(st.investment_commission, 0) <> 0
       AND st.investment_action IN ('DIVIDEND', 'INTEREST', 'CAPITAL_GAIN', 'CAPITAL_GAIN_SHORT',
                                    'CAPITAL_GAIN_LONG', 'RETURN_OF_CAPITAL')
       AND NOT EXISTS (
           SELECT 1 FROM scheduled_investment_charges c
            WHERE c.scheduled_transaction_id = st.id
              AND c.scheduled_transaction_split_id IS NULL);
END $fn$;

SELECT backfill_scheduled_investment_charge_lines(NULL);
