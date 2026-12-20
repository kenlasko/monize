-- The traded option actions take charge lines as their bases do (issue #3166)
--
-- BUY_TO_OPEN and BUY_TO_CLOSE are purchases, SELL_TO_CLOSE and SELL_TO_OPEN
-- sales, so each takes the commission lines a BUY or a SELL takes.
-- investment_action_takes_charges is redefined from its latest definition
-- (20261211184117_money_activities_take_charges.sql) with the four added.
-- actionTakesChargeLines (backend/src/securities/investment-charges.util.ts)
-- is the same list; a guard spec compares the two in both directions.
--
-- The function compares text, so it names the values the previous migration
-- added without using the enum type in the same transaction.
-- Expand only: the function answers true for four more values.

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
    'MISC_EXPENSE',
    'BUY_TO_OPEN',
    'SELL_TO_CLOSE',
    'SELL_TO_OPEN',
    'BUY_TO_CLOSE'
  );
$$;
