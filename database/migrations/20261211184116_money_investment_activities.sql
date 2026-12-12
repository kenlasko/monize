-- Microsoft Money's remaining investment activities (issue #2975)
--
-- Gives every Money investment activity an action of its own, one to one:
-- short sale and buy to cover, the medium-term capital gain and its reinvested
-- twin, other income and other expense, and the four employee stock option
-- events. `docs/specs/money-investment-activities.md` is the definition.
--
-- ADD VALUE IF NOT EXISTS is idempotent, and no value is used within this
-- migration, so running inside the migration runner's transaction is safe.

ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'SHORT_SELL';
ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'BUY_TO_COVER';
ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'CAPITAL_GAIN_MEDIUM';
ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'REINVEST_CAPITAL_GAIN_MEDIUM';
ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'MISC_INCOME';
ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'MISC_EXPENSE';
ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'OPTION_GRANT';
ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'OPTION_VEST';
ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'OPTION_EXERCISE';
ALTER TYPE investment_action ADD VALUE IF NOT EXISTS 'OPTION_EXPIRE';
