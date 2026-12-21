-- Traded option actions (issue #3166, docs/specs/stock-options.md section 6.2)
--
-- Buy to Open, Sell to Close, Sell to Open and Buy to Close: Microsoft Money's
-- traded call and put activities. Each is a refinement of an existing action
-- (BUY, SELL, SHORT_SELL and BUY_TO_COVER), so it moves shares, cash and basis
-- exactly as its base does. EXERCISE, ASSIGNMENT and EXPIRATION come with the
-- phases that fold them.
--
-- ADD VALUE IF NOT EXISTS is idempotent, and no value is used within this
-- migration, so running inside the migration runner's transaction is safe.

ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'BUY_TO_OPEN';
ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'SELL_TO_CLOSE';
ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'SELL_TO_OPEN';
ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'BUY_TO_CLOSE';
