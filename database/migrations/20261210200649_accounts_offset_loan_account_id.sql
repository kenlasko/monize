-- Loan offset accounts (docs/specs/loan-offset-accounts.md): a transaction or
-- savings account may be linked to one loan or mortgage as its offset
-- account. The positive balances of a loan's offset accounts reduce the
-- balance the loan's interest is charged on; the repayment is unchanged, so
-- the extra goes to principal and the loan finishes sooner.
--
-- Nullable; ON DELETE SET NULL so deleting the loan just unlinks its offsets.
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS offset_loan_account_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_accounts_offset_loan_account'
  ) THEN
    ALTER TABLE accounts
      ADD CONSTRAINT fk_accounts_offset_loan_account
      FOREIGN KEY (offset_loan_account_id) REFERENCES accounts(id) ON DELETE SET NULL;
  END IF;
END $$;

ALTER TABLE accounts DROP CONSTRAINT IF EXISTS chk_accounts_offset_not_self;
ALTER TABLE accounts
  ADD CONSTRAINT chk_accounts_offset_not_self
  CHECK (offset_loan_account_id IS NULL OR offset_loan_account_id <> id);

CREATE INDEX IF NOT EXISTS idx_accounts_offset_loan_account_id
  ON accounts(offset_loan_account_id)
  WHERE offset_loan_account_id IS NOT NULL;
