-- Option exercise and assignment actions (issue #3166,
-- docs/specs/stock-options.md sections 6.2, 6.3 and 7, invariant SO-3)
--
-- EXERCISE closes units of a long traded call or put and ASSIGNMENT closes
-- units of a written one. Each writes a linked BUY or SELL of the underlying
-- at the strike, and that stock leg carries the charges; the option leg moves
-- no cash and takes no charge lines, so investment_action_takes_charges is
-- unchanged.
--
-- ADD VALUE IF NOT EXISTS is idempotent, and no value is used within this
-- migration, so running inside the migration runner's transaction is safe.

ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'EXERCISE';
ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'ASSIGNMENT';
