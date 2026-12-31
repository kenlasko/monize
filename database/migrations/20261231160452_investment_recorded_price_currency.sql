-- Record the currency a trade's price is in when its security's changes
-- (issue #3465, INV-PRICE-001)
--
-- A trade's price is in its security's currency, and nothing on the row said
-- which that was. Once the security moved to another currency, a trade with
-- its own exchange rate was read in the new one. The write that changes a
-- security's currency now stores the old one here first.
--
-- No backfill: a currency changed before this column existed left no trace on
-- the trades, and NULL keeps the reading they had. A trade is stamped the next
-- time its security's currency changes.
--
-- No foreign key: the code is only compared with the security's own, and
-- must neither block nor follow the deletion of a currency.
--
-- Expand only: a new nullable column the previous release never reads.
-- Idempotent: safe to run repeatedly.

ALTER TABLE investment_transactions
  ADD COLUMN IF NOT EXISTS recorded_price_currency VARCHAR(3);

COMMENT ON COLUMN investment_transactions.recorded_price_currency IS
  'The currency price was in before its security moved to another one: written, on a trade carrying its own rate, by the edit, undo or redo that changes the security''s currency. NULL means no such change: the currency is read off the rate and the settlement currency (INV-PRICE-001).';
