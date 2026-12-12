-- The new Money investment activities that take charge lines (issue #2975)
--
-- Every refinement takes what its base takes (SHORT_SELL and BUY_TO_COVER as
-- a sale and a purchase, CAPITAL_GAIN_MEDIUM and MISC_INCOME as a
-- distribution, REINVEST_CAPITAL_GAIN_MEDIUM as a reinvestment), and an other
-- expense (MISC_EXPENSE) is its charge lines and nothing else.
-- actionTakesChargeLines (backend/src/securities/investment-charges.util.ts)
-- is the same list; a guard spec compares the two in both directions.
--
-- The function compares text, so it names the values the previous migration
-- added without using the enum type in the same transaction.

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
    'RETURN_OF_CAPITAL',
    'SHORT_SELL',
    'BUY_TO_COVER',
    'CAPITAL_GAIN_MEDIUM',
    'REINVEST_CAPITAL_GAIN_MEDIUM',
    'MISC_INCOME',
    'MISC_EXPENSE'
  );
$$;
