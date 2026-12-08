-- Install the commit check of INV-CHARGE-001 (#2916): an investment row's
-- commission is the sum of its charge lines, and only an action that takes
-- lines owns any. 20261201213205_investment_charges.sql defined the check,
-- assert_investment_commission_is_charge_sum(), and installed no trigger that
-- calls it, because a pod of the release before it writes a commission with no
-- line. This file settles what such a pod wrote and installs the two
-- DEFERRABLE INITIALLY DEFERRED constraint triggers, with exactly the
-- statements the integration harness has installed since that release
-- (backend/test/helpers/investment-commission-check.ts).
--
-- contract-after: 1.22.0
-- 1.22.0 is the release that writes the lines beside the commission; a pod of
-- 1.21.x writes a commission alone, and the check refuses that write at commit
-- (a 500) for the length of a rolling update onto this schema. The file ships
-- in the release after v1.22.0, when the release left behind writes the lines
-- too. Merged before v1.22.0 is tagged, the lines table and this check would
-- ship together and the release left behind would be 1.21.x; a Recreate
-- rollout avoids the window either way.
--
-- First, what such a pod wrote is settled by settle_investment_charge_lines,
-- defined here and run over every row; its comment states the rule, and a
-- restore of a backup taken before this file runs it for the rows it inserts.
-- A re-apply finds nothing to settle; the triggers are dropped before they
-- are created.

-- The backfill's investment-row step as a function of its own, and the
-- backfill redefined to call it, so the settlement below runs that step and
-- never the backfill's scheduled-line step (5b), which clears a scheduled
-- split distribution's commission: written for schedules from before
-- template lines, it would now clear the sum of a schedule's template lines.
-- Step 5a of the backfill below, on its own: one FEE line per commission on
-- an investment row that owns none (spec 11.2 and 11.3), and nothing about a
-- schedule. The settlement that installs the commit check runs this alone
-- (settle_investment_charge_lines): a scheduled split line's commission is by
-- then the sum of its template lines, which step 5b would clear.
CREATE OR REPLACE FUNCTION backfill_investment_row_charge_lines(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    -- 5a. One FEE line per commission (spec 11.2 and 11.3). Each rule reads a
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
    -- Idempotent by the NOT EXISTS in `legacy` (a row that owns a line is
    -- skipped). The clause below guards nothing by itself: the migration lint
    -- asks every INSERT for one and cannot see a guard inside a CTE.
    ON CONFLICT DO NOTHING;
END $fn$;

-- The backfill of the rows written before charge lines existed (spec sections
-- 11.2 to 11.4). Migration 20261201213205_investment_charges.sql ran it over
-- every row once; a restore of an older backup runs it for the rows it
-- inserted (backend/src/backup/restore-legacy-normalizations.ts).
CREATE OR REPLACE FUNCTION backfill_investment_charge_lines(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    -- 5a. One FEE line per commission (spec 11.2 and 11.3), on the investment
    -- rows: backfill_investment_row_charge_lines.
    PERFORM backfill_investment_row_charge_lines(p_user_id);

    -- 5b. A commission on a scheduled split line that is a cash distribution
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

-- Settle what a pod of the release before the charge lines wrote (INV-CHARGE-001,
-- #2916), for one user's rows or (NULL) every row. The commission is the
-- figure every cost basis, proceeds and gain reads, so it is kept and the
-- lines are brought to it; no total, no cash row and no balance moves, except
-- the backfill's own netting of a distribution whose cash row is already the
-- net. In order:
-- 1. a commission with no line gets its one FEE line, by the backfill's
--    investment-row step (backfill_investment_row_charge_lines), never its
--    scheduled-line step;
-- 2. a line on a row whose action takes none (an edit that changed the action)
--    is removed, the commission kept as the legacy figure spec 11.2 keeps;
-- 3. a row whose commission its lines do not come to:
--    a. a commission of zero or less: the lines are removed (a negative one is
--       a rebate no line can state, which the check admits with none);
--    b. several lines above the commission: which of them the edit lowered
--       cannot be known, so the lines after the first are removed and the
--       first is settled as a row with one line is (c);
--    c. one line: it becomes the commission, keeping its kind, category and
--       memo, as resolveChargePlan settles such a row on a write;
--    d. several lines below the commission: one uncategorized FEE line of the
--       difference is added after them, or, on a row already holding the
--       limit of 20, the difference goes on its last line.
-- Each step finds nothing to do once the rows agree, so a second run writes
-- nothing. Migration 20261208033446_investment_commission_check_triggers.sql
-- ran it over every row before it installed the commit check; a restore of a
-- backup taken before that runs it for the rows it inserted
-- (backend/src/backup/restore-legacy-normalizations.ts).
CREATE OR REPLACE FUNCTION settle_investment_charge_lines(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    -- 1. A commission with no line, on the investment rows alone: the full
    -- backfill would also clear a scheduled split line's commission, which is
    -- by now the sum of its template lines.
    PERFORM backfill_investment_row_charge_lines(p_user_id);

    -- 2. Lines on an action that takes none.
    DELETE FROM investment_transaction_charges c
     USING investment_transactions it
     WHERE it.id = c.investment_transaction_id
       AND (p_user_id IS NULL OR it.user_id = p_user_id)
       AND NOT investment_action_takes_charges(it.action::text);

    -- 3a. No commission, or a rebate: no line.
    DELETE FROM investment_transaction_charges c
     USING investment_transactions it
     WHERE it.id = c.investment_transaction_id
       AND (p_user_id IS NULL OR it.user_id = p_user_id)
       AND investment_action_takes_charges(it.action::text)
       AND COALESCE(it.commission, 0) <= 0;

    -- 3b. Several lines above the commission: the first is kept.
    WITH disagreeing AS (
        SELECT it.id
          FROM investment_transactions it
          JOIN investment_transaction_charges c ON c.investment_transaction_id = it.id
         WHERE (p_user_id IS NULL OR it.user_id = p_user_id)
           AND investment_action_takes_charges(it.action::text)
         GROUP BY it.id, it.commission
        HAVING COUNT(*) > 1
           AND COALESCE(it.commission, 0) < SUM(c.amount)
    ), ranked AS (
        SELECT c.id,
               ROW_NUMBER() OVER (PARTITION BY c.investment_transaction_id
                                  ORDER BY c.sort_order, c.id) AS position
          FROM investment_transaction_charges c
          JOIN disagreeing ON disagreeing.id = c.investment_transaction_id
    )
    DELETE FROM investment_transaction_charges c
     USING ranked
     WHERE c.id = ranked.id
       AND ranked.position > 1;

    -- 3c. One line, resized to the commission.
    WITH disagreeing AS (
        SELECT it.id, COALESCE(it.commission, 0) AS commission
          FROM investment_transactions it
          JOIN investment_transaction_charges c ON c.investment_transaction_id = it.id
         WHERE (p_user_id IS NULL OR it.user_id = p_user_id)
           AND investment_action_takes_charges(it.action::text)
         GROUP BY it.id, it.commission
        HAVING COUNT(*) = 1
           AND COALESCE(it.commission, 0) <> SUM(c.amount)
    )
    UPDATE investment_transaction_charges c
       SET amount = disagreeing.commission
      FROM disagreeing
     WHERE c.investment_transaction_id = disagreeing.id;

    -- 3d. Several lines below the commission, on a row at the limit: the
    -- difference on its last line.
    WITH disagreeing AS (
        SELECT it.id, COALESCE(it.commission, 0) - SUM(c.amount) AS difference
          FROM investment_transactions it
          JOIN investment_transaction_charges c ON c.investment_transaction_id = it.id
         WHERE (p_user_id IS NULL OR it.user_id = p_user_id)
           AND investment_action_takes_charges(it.action::text)
         GROUP BY it.id, it.commission
        HAVING COUNT(*) >= 20
           AND COALESCE(it.commission, 0) > SUM(c.amount)
    ), last_line AS (
        SELECT DISTINCT ON (c.investment_transaction_id)
               c.id, disagreeing.difference
          FROM investment_transaction_charges c
          JOIN disagreeing ON disagreeing.id = c.investment_transaction_id
         ORDER BY c.investment_transaction_id, c.sort_order DESC, c.id DESC
    )
    UPDATE investment_transaction_charges c
       SET amount = c.amount + last_line.difference
      FROM last_line
     WHERE c.id = last_line.id;

    -- 3d. Below the limit: the difference as one more line.
    WITH disagreeing AS (
        SELECT it.id, it.user_id,
               COALESCE(it.commission, 0) - SUM(c.amount) AS difference,
               MAX(c.sort_order) + 1 AS next_order
          FROM investment_transactions it
          JOIN investment_transaction_charges c ON c.investment_transaction_id = it.id
         WHERE (p_user_id IS NULL OR it.user_id = p_user_id)
           AND investment_action_takes_charges(it.action::text)
         GROUP BY it.id, it.user_id, it.commission
        HAVING COALESCE(it.commission, 0) > SUM(c.amount)
    )
    INSERT INTO investment_transaction_charges
        (user_id, investment_transaction_id, kind, amount, sort_order, needs_review)
    SELECT disagreeing.user_id, disagreeing.id, 'FEE', disagreeing.difference,
           disagreeing.next_order, false
      FROM disagreeing
    -- Idempotent by the HAVING in `disagreeing` (a row whose lines come to
    -- its commission is skipped). The clause below guards nothing by itself:
    -- the migration lint asks every INSERT for one and cannot see a guard
    -- inside a CTE.
    ON CONFLICT DO NOTHING;
END $fn$;

SELECT settle_investment_charge_lines(NULL);

-- 4. The check, at commit -----------------------------------------------------
-- Deferred, because a row and its lines are written by separate statements.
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
