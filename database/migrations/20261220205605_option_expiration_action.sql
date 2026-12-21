-- Option expiry action (issue #3166, docs/specs/stock-options.md sections 6.2
-- and 7, invariant SO-2)
--
-- EXPIRATION is Microsoft Money's Expire of a traded call or put: a base
-- action that closes the whole position at zero, so a long realizes minus its
-- basis and a written one realizes its credit. It moves no cash and takes no
-- charge lines, so investment_action_takes_charges is unchanged. EXERCISE and
-- ASSIGNMENT come with phase 3.
--
-- ADD VALUE IF NOT EXISTS is idempotent, and the value is not used within this
-- migration, so running inside the migration runner's transaction is safe.

ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'EXPIRATION';
