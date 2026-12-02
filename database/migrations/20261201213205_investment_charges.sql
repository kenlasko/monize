-- Charge lines and the income category of an investment transaction
-- (docs/specs/investment-charges.md, issue #2656, the second phase of #2481).
--
-- 1. investment_transaction_charges: the fees and taxes of one investment
--    transaction, each a kind, an amount, an optional expense category and an
--    optional memo, with its RLS policy and its own ENABLE.
-- 2. investment_transactions.income_category_id: the one category a
--    distribution's gross is reported under.
-- 3. investment_commission_is_charge_sum (INV-CHARGE-001): a deferred
--    constraint trigger on both tables. At commit, a row of an action that
--    takes charge lines has commission equal to the sum of its lines, and a
--    row of any other action owns none. The action list is one SQL function,
--    investment_action_takes_charges(text). One figure is outside it: a
--    negative commission, a rebate a file import recorded, which no line can
--    state (a line's amount is never negative) and which therefore owns none.
-- 4. category_type_fits_investment (INV-CHARGE-004): a line takes a category of
--    type expense and a distribution one of type income, checked by BEFORE
--    triggers through assert_category_has_type; and a category held that way
--    cannot change its type (categories_sync_type, category_type_held).
-- 5. The rows written before this (spec sections 11.2 to 11.4). No balance
--    moves and no cash row's amount is rewritten:
--      * a BUY, SELL or REINVEST with a commission gets one FEE line of it;
--      * a cash distribution with a commission that an applied email trade
--        request booked gets one FEE line (its total already is the net);
--      * a cash distribution whose linked cash row is (total - commission) at
--        the row's rate, and not total at that rate, gets one FEE line and its
--        total becomes total - commission, the net its cash row already holds
--        (the KMyMoney import's shape);
--      * every other cash distribution with a commission gets one FEE line
--        marked needs_review: its deposit and its charge are both kept, so its
--        gross now reads as the deposit plus the charge;
--      * a share-only action or a transfer leg with a commission is untouched;
--      * an income category stored on the linked cash row of an income action
--        moves to income_category_id and is cleared on the cash row;
--      * a commission left on a scheduled split line that is a cash
--        distribution, or on such a line of an occurrence override, is cleared
--        (spec 11.5): posting never applied it, and a distribution's cash is
--        now its gross less its commission.
--
-- Rollout: the tables, the column and the backfill only add. The check of
-- point 3 does not: a pod still running the previous release writes a
-- commission without a line, and the check refuses such a write of a non-zero
-- commission (a 500) until that pod is replaced. It ships here, with the
-- writers, because docs/future-plans/investment-charges.md places it in this
-- phase and a check that admitted a row with no line would still refuse the
-- previous release's edit of a migrated row's commission.
--
-- Idempotent: safe to run multiple times.

-- 1. The lines ----------------------------------------------------------------

CREATE TABLE IF NOT EXISTS investment_transaction_charges (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    investment_transaction_id UUID NOT NULL REFERENCES investment_transactions(id) ON DELETE CASCADE,
    kind VARCHAR(10) NOT NULL,
    -- In the security's currency, the unit investment_transactions.commission is in.
    amount NUMERIC(24,8) NOT NULL,
    category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
    memo VARCHAR(255),
    sort_order INTEGER NOT NULL DEFAULT 0,
    -- Set only by the backfill below; cleared by the next write that states the row's lines.
    needs_review BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_investment_transaction_charges_kind CHECK (kind IN ('FEE', 'TAX')),
    CONSTRAINT chk_investment_transaction_charges_amount CHECK (amount >= 0)
);

CREATE INDEX IF NOT EXISTS idx_investment_transaction_charges_transaction
    ON investment_transaction_charges(investment_transaction_id);
CREATE INDEX IF NOT EXISTS idx_investment_transaction_charges_user
    ON investment_transaction_charges(user_id);
CREATE INDEX IF NOT EXISTS idx_investment_transaction_charges_category
    ON investment_transaction_charges(category_id);

DROP TRIGGER IF EXISTS update_investment_transaction_charges_updated_at ON investment_transaction_charges;
CREATE TRIGGER update_investment_transaction_charges_updated_at
  BEFORE UPDATE ON investment_transaction_charges
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE investment_transaction_charges ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS investment_transaction_charges_isolation ON investment_transaction_charges;
CREATE POLICY investment_transaction_charges_isolation ON investment_transaction_charges
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

-- 2. The income category ------------------------------------------------------

ALTER TABLE investment_transactions
    ADD COLUMN IF NOT EXISTS income_category_id UUID REFERENCES categories(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_investment_transactions_income_category
    ON investment_transactions(income_category_id) WHERE income_category_id IS NOT NULL;

-- 3. commission is the sum of the lines ---------------------------------------

-- The actions that take charge lines: every action whose base is BUY, SELL,
-- DIVIDEND, INTEREST, CAPITAL_GAIN, REINVEST or RETURN_OF_CAPITAL.
-- actionTakesChargeLines (backend/src/securities/investment-charges.util.ts)
-- is the same list; a guard spec compares the two in both directions.
CREATE OR REPLACE FUNCTION investment_action_takes_charges(p_action text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_action IN (
    'BUY',
    'SELL',
    'REDEEM',
    'DIVIDEND',
    'INTEREST',
    'CAPITAL_GAIN',
    'CAPITAL_GAIN_SHORT',
    'CAPITAL_GAIN_LONG',
    'REINVEST',
    'REINVEST_INTEREST',
    'REINVEST_CAPITAL_GAIN_SHORT',
    'REINVEST_CAPITAL_GAIN_LONG',
    'RETURN_OF_CAPITAL'
  );
$$;

-- SECURITY DEFINER with a pinned search_path: the check reads the row and its
-- lines whatever scope the writer holds.
CREATE OR REPLACE FUNCTION assert_investment_commission_is_charge_sum() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_ids uuid[];
    v_id uuid;
    v_action text;
    v_commission numeric;
    v_sum numeric;
    v_count integer;
BEGIN
    IF TG_TABLE_NAME = 'investment_transactions' THEN
        -- Decided here and not in a WHEN clause: a trigger definition that
        -- names a column refuses any later ALTER COLUMN ... TYPE of it. A row
        -- inserted with no commission owns no line yet (a line inserted for it
        -- later is checked by the trigger on the lines), and an update that
        -- moves neither figure cannot break the equality.
        IF TG_OP = 'INSERT' THEN
            IF COALESCE(NEW.commission, 0) = 0 THEN
                RETURN NULL;
            END IF;
        ELSIF OLD.commission IS NOT DISTINCT FROM NEW.commission
              AND OLD.action IS NOT DISTINCT FROM NEW.action THEN
            RETURN NULL;
        END IF;
        v_ids := ARRAY[NEW.id];
    ELSIF TG_OP = 'DELETE' THEN
        v_ids := ARRAY[OLD.investment_transaction_id];
    ELSIF TG_OP = 'UPDATE' THEN
        v_ids := ARRAY[OLD.investment_transaction_id, NEW.investment_transaction_id];
    ELSE
        v_ids := ARRAY[NEW.investment_transaction_id];
    END IF;

    FOREACH v_id IN ARRAY v_ids LOOP
        SELECT t.action::text, COALESCE(t.commission, 0)
          INTO v_action, v_commission
          FROM investment_transactions t WHERE t.id = v_id;
        -- Gone by commit: the row was deleted and its lines went with it.
        CONTINUE WHEN NOT FOUND;

        SELECT COALESCE(SUM(c.amount), 0), COUNT(*)
          INTO v_sum, v_count
          FROM investment_transaction_charges c WHERE c.investment_transaction_id = v_id;

        IF investment_action_takes_charges(v_action) THEN
            -- A negative commission is a rebate a file import recorded. A line's
            -- amount is never negative, so no line can state it: such a row keeps
            -- the figure, read as it always was, and owns no line.
            IF v_commission <> v_sum AND NOT (v_commission < 0 AND v_count = 0) THEN
                RAISE EXCEPTION 'investment transaction % has a commission of % and charge lines totalling %', v_id, v_commission, v_sum
                    USING ERRCODE = '23514', CONSTRAINT = 'investment_commission_is_charge_sum', TABLE = 'investment_transactions';
            END IF;
        ELSIF v_count > 0 THEN
            RAISE EXCEPTION 'investment transaction % has action %, which takes no charge lines, and owns %', v_id, v_action, v_count
                USING ERRCODE = '23514', CONSTRAINT = 'investment_commission_is_charge_sum', TABLE = 'investment_transaction_charges';
        END IF;
    END LOOP;
    RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION assert_investment_commission_is_charge_sum() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_investment_transactions_charge_sum ON investment_transactions;
CREATE CONSTRAINT TRIGGER trg_investment_transactions_charge_sum
    AFTER INSERT OR UPDATE ON investment_transactions
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION assert_investment_commission_is_charge_sum();

DROP TRIGGER IF EXISTS trg_investment_transaction_charges_charge_sum ON investment_transaction_charges;
CREATE CONSTRAINT TRIGGER trg_investment_transaction_charges_charge_sum
    AFTER INSERT OR UPDATE OR DELETE ON investment_transaction_charges
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION assert_investment_commission_is_charge_sum();

-- 4. The category type rule ---------------------------------------------------

-- SECURITY DEFINER with a pinned search_path, and the category owner's lock
-- taken shared before the type is read, for the reasons
-- assert_category_fits_category_row gives.
CREATE OR REPLACE FUNCTION assert_category_has_type(p_category_id uuid, p_required text, p_table text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE owner_id uuid; category_kind text;
BEGIN
    SELECT c.user_id INTO owner_id FROM categories c WHERE c.id = p_category_id;
    IF owner_id IS NULL THEN
        RETURN; -- the foreign key reports a missing category
    END IF;
    PERFORM pg_advisory_xact_lock_shared(10, hashtext(owner_id::text));
    -- Read under the lock: a type change that held it has committed by now.
    SELECT c.category_type INTO category_kind FROM categories c WHERE c.id = p_category_id;
    IF category_kind IS DISTINCT FROM p_required THEN
        RAISE EXCEPTION 'a category of type % is required here, and this one is of type %', p_required, category_kind
            USING ERRCODE = '23514', CONSTRAINT = 'category_type_fits_investment', TABLE = p_table;
    END IF;
END $$;

REVOKE ALL ON FUNCTION assert_category_has_type(uuid, text, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION require_expense_category_on_investment_charge() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM assert_category_has_type(NEW.category_id, 'expense', TG_TABLE_NAME::text);
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION require_income_category_on_investment_income() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM assert_category_has_type(NEW.income_category_id, 'income', TG_TABLE_NAME::text);
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_investment_charges_category_type_insert ON investment_transaction_charges;
CREATE TRIGGER trg_investment_charges_category_type_insert
    BEFORE INSERT ON investment_transaction_charges
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL)
    EXECUTE FUNCTION require_expense_category_on_investment_charge();

DROP TRIGGER IF EXISTS trg_investment_charges_category_type_update ON investment_transaction_charges;
CREATE TRIGGER trg_investment_charges_category_type_update
    BEFORE UPDATE OF category_id ON investment_transaction_charges
    FOR EACH ROW WHEN (NEW.category_id IS NOT NULL
        AND OLD.category_id IS DISTINCT FROM NEW.category_id)
    EXECUTE FUNCTION require_expense_category_on_investment_charge();

DROP TRIGGER IF EXISTS trg_investment_income_category_type_insert ON investment_transactions;
CREATE TRIGGER trg_investment_income_category_type_insert
    BEFORE INSERT ON investment_transactions
    FOR EACH ROW WHEN (NEW.income_category_id IS NOT NULL)
    EXECUTE FUNCTION require_income_category_on_investment_income();

DROP TRIGGER IF EXISTS trg_investment_income_category_type_update ON investment_transactions;
CREATE TRIGGER trg_investment_income_category_type_update
    BEFORE UPDATE OF income_category_id ON investment_transactions
    FOR EACH ROW WHEN (NEW.income_category_id IS NOT NULL
        AND OLD.income_category_id IS DISTINCT FROM NEW.income_category_id)
    EXECUTE FUNCTION require_income_category_on_investment_income();

-- Whether a charge line, or a distribution, holds the category: the two
-- questions a type change asks.
CREATE OR REPLACE FUNCTION category_held_as_investment_charge(p_category_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM investment_transaction_charges WHERE category_id = p_category_id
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
  );
$$;

REVOKE ALL ON FUNCTION category_held_as_investment_income(uuid) FROM PUBLIC;

-- The runtime role calls the two functions from the category service, which
-- names the category it refuses. db-init grants them on a fresh install
-- (backend/src/common/db/app-role.ts); a migration names no role, so on an
-- upgrade the grant is db-init's at the next start, as for
-- category_held_by_category_row.

CREATE OR REPLACE FUNCTION categories_sync_type() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE parent_type text;
BEGIN
    -- A child takes its parent's type on insert and on a move.
    IF NEW.parent_id IS NOT NULL
       AND (TG_OP = 'INSERT' OR NEW.parent_id IS DISTINCT FROM OLD.parent_id) THEN
        SELECT p.category_type INTO parent_type FROM categories p WHERE p.id = NEW.parent_id;
        IF parent_type IS NOT NULL THEN
            NEW.category_type := parent_type;
        END IF;
    END IF;

    -- A type change must not strand a holder that takes only some types.
    -- Exclusive against every shared holder of the owner's lock.
    IF TG_OP = 'UPDATE' AND OLD.category_type IS DISTINCT FROM NEW.category_type THEN
        PERFORM pg_advisory_xact_lock(10, hashtext(NEW.user_id::text));
        -- A category that becomes a Transfer one must not be held by a category row.
        IF NEW.category_type = 'transfer' AND category_held_by_category_row(NEW.id) THEN
            RAISE EXCEPTION 'category % is held by a row that takes only an Income or Expense category', NEW.id
                USING ERRCODE = '23514', CONSTRAINT = 'category_type_held', TABLE = 'categories';
        END IF;
        -- One a charge line holds stays an Expense category.
        IF NEW.category_type <> 'expense' AND category_held_as_investment_charge(NEW.id) THEN
            RAISE EXCEPTION 'category % is held by an investment charge line, which takes only an Expense category', NEW.id
                USING ERRCODE = '23514', CONSTRAINT = 'category_type_held', TABLE = 'categories';
        END IF;
        -- One a distribution holds stays an Income category.
        IF NEW.category_type <> 'income' AND category_held_as_investment_income(NEW.id) THEN
            RAISE EXCEPTION 'category % is held by an investment distribution, which takes only an Income category', NEW.id
                USING ERRCODE = '23514', CONSTRAINT = 'category_type_held', TABLE = 'categories';
        END IF;
    END IF;
    RETURN NEW;
END $$;

-- 5. Rows written before this -------------------------------------------------

-- The backfill is a function because two callers need the one rule: this
-- migration, for every row the database holds (p_user_id NULL), and a restore
-- of a backup written before charge lines existed, for the rows it has just
-- inserted for one user (backend/src/backup/restore-legacy-normalizations.ts).
-- SECURITY INVOKER: a restore reaches only the rows its own scope owns.
CREATE OR REPLACE FUNCTION backfill_investment_charge_lines(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    -- 5a. A category on the linked cash row of an income action (spec 11.4): the
    -- Money and KMyMoney writers put one there. An Income category moves to the
    -- investment row, which is where the model holds it; any other is left stored
    -- and stays excluded from category figures by linkage.
    WITH moved AS (
        UPDATE investment_transactions it
           SET income_category_id = t.category_id
          FROM transactions t
          JOIN categories c ON c.id = t.category_id
         WHERE t.id = it.transaction_id
           AND t.user_id = it.user_id
           AND c.user_id = it.user_id
           AND c.category_type = 'income'
           AND it.income_category_id IS NULL
           AND (p_user_id IS NULL OR it.user_id = p_user_id)
           -- A shared-expense ledger row refuses the change
           -- (shared_protect_ledger_transaction); it keeps its category, inert.
           AND t.shared_expense_posting_id IS NULL
           AND NOT EXISTS (
               SELECT 1 FROM accounts a
                WHERE a.id = t.account_id AND a.shared_expense_group_id IS NOT NULL)
           AND it.action::text IN (
               'DIVIDEND', 'INTEREST', 'CAPITAL_GAIN', 'CAPITAL_GAIN_SHORT', 'CAPITAL_GAIN_LONG',
               'REINVEST', 'REINVEST_INTEREST', 'REINVEST_CAPITAL_GAIN_SHORT', 'REINVEST_CAPITAL_GAIN_LONG')
           -- Not the accrued-interest companion of a redemption, which holds none.
           AND NOT (it.action::text = 'INTEREST' AND EXISTS (
                   SELECT 1 FROM investment_transactions parent
                    WHERE parent.id = it.linked_transaction_id
                      AND parent.action::text = 'REDEEM'))
        RETURNING it.transaction_id
    )
    UPDATE transactions t
       SET category_id = NULL
      FROM moved
     WHERE t.id = moved.transaction_id;

    -- 5b. One FEE line per commission (spec 11.2 and 11.3). Each rule reads a
    -- column; none guesses a row's source. Rows that already own a line are
    -- skipped, so a second run writes nothing.
    WITH legacy AS (
        SELECT it.id,
               it.user_id,
               it.commission,
               it.total_amount,
               it.action::text IN ('DIVIDEND', 'INTEREST', 'CAPITAL_GAIN', 'CAPITAL_GAIN_SHORT',
                                   'CAPITAL_GAIN_LONG', 'RETURN_OF_CAPITAL') AS is_cash_distribution,
               EXISTS (
                   SELECT 1
                     FROM email_receipts r
                     JOIN ai_review_requests q ON q.email_receipt_id = r.id
                    WHERE r.investment_transaction_id = it.id
                      AND r.user_id = it.user_id
                      AND q.kind = 'email_trade'
                      AND q.status = 'applied'
               ) AS email_booked,
               -- The KMyMoney shape: the cash row is the net and the total the gross.
               (t.id IS NOT NULL
                AND t.amount = ROUND((it.total_amount - it.commission) * it.exchange_rate,
                                     GREATEST(4, LEAST(8, COALESCE(cur.decimal_places, 2))))
                AND t.amount <> ROUND(it.total_amount * it.exchange_rate,
                                      GREATEST(4, LEAST(8, COALESCE(cur.decimal_places, 2))))
               ) AS cash_is_net
          FROM investment_transactions it
          LEFT JOIN transactions t ON t.id = it.transaction_id
          LEFT JOIN currencies cur ON cur.code = t.currency_code
         WHERE COALESCE(it.commission, 0) > 0
           AND (p_user_id IS NULL OR it.user_id = p_user_id)
           AND investment_action_takes_charges(it.action::text)
           AND NOT EXISTS (
               SELECT 1 FROM investment_transaction_charges c
                WHERE c.investment_transaction_id = it.id)
    ), netted AS (
        UPDATE investment_transactions it
           SET total_amount = it.total_amount - it.commission
          FROM legacy
         WHERE it.id = legacy.id
           AND legacy.is_cash_distribution
           AND NOT legacy.email_booked
           AND legacy.cash_is_net
        RETURNING it.id
    )
    INSERT INTO investment_transaction_charges
        (user_id, investment_transaction_id, kind, amount, sort_order, needs_review)
    SELECT legacy.user_id,
           legacy.id,
           'FEE',
           legacy.commission,
           0,
           legacy.is_cash_distribution AND NOT legacy.email_booked AND NOT legacy.cash_is_net
      FROM legacy
    ON CONFLICT DO NOTHING;

    -- 5c. A commission on a scheduled split line that is a cash distribution
    -- (spec 11.5). Posting never applied it: the line's amount was its gross.
    -- A distribution's cash is now its gross less its commission, so a
    -- commission left on such a line (one typed for a trade before the line's
    -- action changed) would lower every future deposit. It is cleared, on the
    -- schedule's own lines and in an occurrence override's lines, so a schedule
    -- posts what it posted before. A single (non-split) distribution schedule
    -- never passes its commission to the posted row and is left as it is.
    UPDATE scheduled_transaction_splits s
       SET investment_commission = 0
      FROM scheduled_transactions st
     WHERE st.id = s.scheduled_transaction_id
       AND (p_user_id IS NULL OR st.user_id = p_user_id)
       AND s.kind = 'investment'
       AND COALESCE(s.investment_commission, 0) <> 0
       AND s.investment_action IN ('DIVIDEND', 'INTEREST', 'CAPITAL_GAIN', 'CAPITAL_GAIN_SHORT',
                                   'CAPITAL_GAIN_LONG', 'RETURN_OF_CAPITAL');

    UPDATE scheduled_transaction_overrides o
       SET splits = (
               SELECT jsonb_agg(
                          CASE WHEN line.value #>> '{investment,action}' IN (
                                        'DIVIDEND', 'INTEREST', 'CAPITAL_GAIN', 'CAPITAL_GAIN_SHORT',
                                        'CAPITAL_GAIN_LONG', 'RETURN_OF_CAPITAL')
                                    AND jsonb_typeof(line.value #> '{investment,commission}') = 'number'
                                    AND (line.value #>> '{investment,commission}')::numeric <> 0
                               THEN jsonb_set(line.value, '{investment,commission}', '0'::jsonb)
                               ELSE line.value
                          END
                          ORDER BY line.ordinality)
                 FROM jsonb_array_elements(o.splits) WITH ORDINALITY AS line(value, ordinality))
      FROM scheduled_transactions st
     WHERE st.id = o.scheduled_transaction_id
       AND (p_user_id IS NULL OR st.user_id = p_user_id)
       AND jsonb_typeof(o.splits) = 'array'
       AND EXISTS (
               SELECT 1
                 FROM jsonb_array_elements(o.splits) AS line(value)
                WHERE line.value #>> '{investment,action}' IN (
                          'DIVIDEND', 'INTEREST', 'CAPITAL_GAIN', 'CAPITAL_GAIN_SHORT',
                          'CAPITAL_GAIN_LONG', 'RETURN_OF_CAPITAL')
                  AND jsonb_typeof(line.value #> '{investment,commission}') = 'number'
                  AND (line.value #>> '{investment,commission}')::numeric <> 0);
END $fn$;

SELECT backfill_investment_charge_lines(NULL);
