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
-- What is settled first, in order (docs/specs/investment-charges.md 11.2 and
-- docs/system-invariants.md INV-CHARGE-001). The commission is the figure
-- every cost basis, proceeds and gain reads, so it is kept and the lines are
-- brought to it; no total, no cash row and no balance moves, except the
-- backfill's own netting of a distribution whose cash row is already the net.
-- 1. A commission with no line gets its one FEE line, by the backfill the
--    first migration ran (backfill_investment_charge_lines).
-- 2. A line on a row whose action takes none (a previous-release edit that
--    changed the action) is removed; the commission stays as the legacy
--    figure spec 11.2 keeps on such a row.
-- 3. A row whose commission its lines do not come to (a previous-release edit
--    of the commission beside lines it never saw):
--    a. a commission of zero or less: the lines are removed (a negative one
--       is a rebate no line can state, which the check admits with none);
--    b. several lines above the commission: which of them the edit lowered
--       cannot be known, so the lines after the first are removed and the
--       first is settled as a row with one line is (c);
--    c. one line: it becomes the commission, keeping its kind, category and
--       memo, as resolveChargePlan settles such a row on a write;
--    d. several lines below the commission: the lines are kept and one
--       uncategorized FEE line of the difference is added after them.
-- Each step finds nothing to do once the rows agree, so a re-apply writes
-- nothing; the triggers are dropped before they are created.

-- 1. A commission with no line ------------------------------------------------
SELECT backfill_investment_charge_lines(NULL);

-- 2. Lines on an action that takes none ---------------------------------------
DELETE FROM investment_transaction_charges c
 USING investment_transactions it
 WHERE it.id = c.investment_transaction_id
   AND NOT investment_action_takes_charges(it.action::text);

-- 3a. No commission, or a rebate: no line -------------------------------------
DELETE FROM investment_transaction_charges c
 USING investment_transactions it
 WHERE it.id = c.investment_transaction_id
   AND investment_action_takes_charges(it.action::text)
   AND COALESCE(it.commission, 0) <= 0;

-- 3b. Several lines above the commission: the first is kept --------------------
WITH disagreeing AS (
    SELECT it.id
      FROM investment_transactions it
      JOIN investment_transaction_charges c ON c.investment_transaction_id = it.id
     WHERE investment_action_takes_charges(it.action::text)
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

-- 3c. One line, resized to the commission -------------------------------------
WITH disagreeing AS (
    SELECT it.id, COALESCE(it.commission, 0) AS commission
      FROM investment_transactions it
      JOIN investment_transaction_charges c ON c.investment_transaction_id = it.id
     WHERE investment_action_takes_charges(it.action::text)
     GROUP BY it.id, it.commission
    HAVING COUNT(*) = 1
       AND COALESCE(it.commission, 0) <> SUM(c.amount)
)
UPDATE investment_transaction_charges c
   SET amount = disagreeing.commission
  FROM disagreeing
 WHERE c.investment_transaction_id = disagreeing.id;

-- 3d. Several lines below the commission: the difference as one more line -----
WITH disagreeing AS (
    SELECT it.id, it.user_id,
           COALESCE(it.commission, 0) - SUM(c.amount) AS difference,
           MAX(c.sort_order) + 1 AS next_order
      FROM investment_transactions it
      JOIN investment_transaction_charges c ON c.investment_transaction_id = it.id
     WHERE investment_action_takes_charges(it.action::text)
     GROUP BY it.id, it.user_id, it.commission
    HAVING COALESCE(it.commission, 0) > SUM(c.amount)
)
INSERT INTO investment_transaction_charges
    (user_id, investment_transaction_id, kind, amount, sort_order, needs_review)
SELECT disagreeing.user_id, disagreeing.id, 'FEE', disagreeing.difference,
       disagreeing.next_order, false
  FROM disagreeing
 WHERE NOT EXISTS (
     SELECT 1 FROM investment_transaction_charges x
      WHERE x.investment_transaction_id = disagreeing.id
        AND x.sort_order = disagreeing.next_order);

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
