-- A Brokerage line of a split bill or deposit names the brokerage account it
-- trades in (docs/specs/money-investment-activities.md section 6).
--
-- NULL means the brokerage half linked to the schedule's own investment cash
-- account, which is the only one a line could trade in before this column, so
-- every existing line keeps its meaning and the previous release keeps
-- reading the rows it wrote. No ON DELETE action: an account a schedule trades
-- in is refused deletion (backend/src/accounts/account-references.ts).

ALTER TABLE scheduled_transaction_splits
  ADD COLUMN IF NOT EXISTS investment_brokerage_account_id UUID REFERENCES accounts(id);

CREATE INDEX IF NOT EXISTS idx_scheduled_transaction_splits_inv_brokerage
  ON scheduled_transaction_splits(investment_brokerage_account_id)
  WHERE investment_brokerage_account_id IS NOT NULL;
