-- Drop the stored baseline of the portfolio-movement alert for users with a
-- closed investment account (issue #3299).
--
-- The portfolio value the alert compares now counts a closed account that still
-- holds cash or securities, as net worth already did. A baseline stored before
-- was measured without it, so the next run would report the whole difference as
-- a movement of the market. Without a baseline that run only stores a new one
-- (`decideMovement`, step 3). The threshold the user chose is kept.
--
-- Idempotent: a dropped baseline no longer matches.
UPDATE notification_portfolio_state state
   SET baseline_value = NULL,
       baseline_currency = NULL,
       baseline_captured_on = NULL,
       baseline_positions = NULL
 WHERE state.baseline_value IS NOT NULL
   AND EXISTS (
         SELECT 1
           FROM accounts a
          WHERE a.user_id = state.user_id
            AND a.account_type = 'INVESTMENT'
            AND a.is_closed = true);
