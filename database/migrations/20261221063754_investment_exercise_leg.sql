-- Mark an option exercise's stock legs explicitly (issue #3166,
-- docs/specs/stock-options.md sections 6.3 and 8, invariant SO-3)
--
-- exercise_leg is true on a row an option exercise or assignment wrote beside
-- its option leg: the BUY or SELL of the underlying linked to an EXERCISE,
-- ASSIGNMENT or OPTION_EXERCISE, and the MISC_EXPENSE an employee sell to
-- cover withholds (linked to its OPTION_EXERCISE). The column, not the link,
-- decides that a BUY or SELL is a stock leg whose basis_adjustment is read:
-- the KMyMoney and Money imports also link a BUY or SELL to its accrued
-- interest INTEREST companion, and such a row's NULL basis_adjustment means
-- no adjustment, never an unknown option basis.
--
-- Backfill: every such row already stored, by its partner's action (VOID rows
-- included: what a row is does not depend on its status).
--
-- Expand only: a new column with a default the previous release never names.
-- Idempotent: the column is guarded, and a flagged row no longer matches
-- exercise_leg = false, so a second pass updates nothing.

ALTER TABLE investment_transactions
  ADD COLUMN IF NOT EXISTS exercise_leg BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN investment_transactions.exercise_leg IS
  'A leg an option exercise or assignment wrote: the BUY or SELL of the underlying linked to an EXERCISE, ASSIGNMENT or OPTION_EXERCISE, or the sell-to-cover MISC_EXPENSE linked to an OPTION_EXERCISE. The only source of truth for a stock leg (docs/specs/stock-options.md 6.3).';

UPDATE investment_transactions leg
   SET exercise_leg = true
 WHERE leg.exercise_leg = false
   AND leg.action IN ('BUY', 'SELL')
   AND EXISTS (
         SELECT 1
           FROM investment_transactions partner
          WHERE partner.id = leg.linked_transaction_id
            AND partner.action IN ('EXERCISE', 'ASSIGNMENT', 'OPTION_EXERCISE')
       );

UPDATE investment_transactions leg
   SET exercise_leg = true
 WHERE leg.exercise_leg = false
   AND leg.action = 'MISC_EXPENSE'
   AND EXISTS (
         SELECT 1
           FROM investment_transactions partner
          WHERE partner.id = leg.linked_transaction_id
            AND partner.action = 'OPTION_EXERCISE'
       );
