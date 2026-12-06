-- A cross-currency transfer stored with exchange_rate 1 on both legs
-- (issue #2708, finding M-26).
--
-- The Microsoft Money importer wrote exchange_rate 1 on every row it mapped,
-- including both legs of a transfer between accounts in two currencies, and the
-- counterpart row of a split's transfer line. The transfer service trusts a
-- stored positive rate (heldTransferRate), so an amount edit through the AI
-- assistant or MCP scaled 1:1 across the currencies: USD 120 became GBP +120.00
-- where the pair's own rate gives +94.08. The importer now writes the rate the
-- app writes (withTransferRates, backend/src/import/mny/map/map-transactions.ts);
-- this heals the rows already imported.
--
-- The rate is the one the two amounts imply, in the convention createTransfer
-- stores: the receiving leg holds |received| / |sent| (receiving-currency units
-- per sending unit) at the column's ten places, the sending leg keeps 1.
--   * a plain pair: two is_transfer rows linking to each other, in different
--     currencies, both at 1, the positive one is the receiving leg;
--   * a split's transfer line: the counterpart row (its linked_transaction_id
--     is the split parent) takes |counterpart.amount| / |line.amount|.
-- amount, original_* and every balance are left alone; updated_at moves, as
-- its trigger makes it on every update. The divisor goes through NULLIF
-- because PostgreSQL does not promise to evaluate the zero filters first.
--
-- No column records which importer wrote a row, so this heals any such pair or
-- counterpart. A 1 that the two amounts contradict is wrong whatever wrote it,
-- and the amounts, not the rate, are the facts a transfer is made of.
--
-- Deliberately not healed:
--   * a pair whose amounts an earlier 1:1 edit already made equal: it reads
--     as a genuine 1:1 transfer and cannot be told apart from one;
--   * the before-snapshot of an undo recorded before this ran: undoing that
--     edit restores the rate 1 it holds;
--   * a row with a zero amount on either side, or two amounts of one sign: no
--     positive rate can be derived from them;
--   * a derived rate that rounds to exactly 1 (a genuine 1:1 pair) or that the
--     column cannot hold (at or above 1e10);
--   * a leg carrying a foreign entry (original_currency_code): its rate is
--     the one to that original currency, not the transfer's;
--   * a leg with amount_is_provisional: the importer's estimate, not what
--     moved, so the rate it implies is an estimate too;
--   * a shared-expense ledger row (shared_expense_posting_id, or an account in
--     a shared group): the journal writes those and
--     shared_protect_ledger_transaction refuses the edit.
--
-- The count is not known in advance, so it is raised as a NOTICE, which
-- db-migrate logs at startup.
--
-- Re-runnable: a healed row no longer carries exchange_rate = 1, so a second
-- pass selects nothing. Data only: schema.sql does not change.

DO $$
DECLARE
    healed_pairs INTEGER;
    healed_splits INTEGER;
BEGIN
    UPDATE transactions t
    SET exchange_rate = ROUND(ABS(t.amount) / NULLIF(ABS(o.amount), 0), 10)
    FROM transactions o, accounts ta, accounts oa
    WHERE t.linked_transaction_id = o.id
      AND o.linked_transaction_id = t.id
      AND ta.id = t.account_id
      AND oa.id = o.account_id
      AND t.is_transfer
      AND o.is_transfer
      AND t.currency_code <> o.currency_code
      AND t.exchange_rate = 1
      AND o.exchange_rate = 1
      AND t.amount > 0
      AND o.amount < 0
      AND NOT t.amount_is_provisional
      AND NOT o.amount_is_provisional
      AND t.original_currency_code IS NULL
      AND o.original_currency_code IS NULL
      AND t.shared_expense_posting_id IS NULL
      AND o.shared_expense_posting_id IS NULL
      AND ta.shared_expense_group_id IS NULL
      AND oa.shared_expense_group_id IS NULL
      AND ROUND(ABS(t.amount) / NULLIF(ABS(o.amount), 0), 10) > 0
      AND ROUND(ABS(t.amount) / NULLIF(ABS(o.amount), 0), 10) < 1e10
      AND ROUND(ABS(t.amount) / NULLIF(ABS(o.amount), 0), 10) <> 1;

    GET DIAGNOSTICS healed_pairs = ROW_COUNT;

    UPDATE transactions c
    SET exchange_rate = ROUND(ABS(c.amount) / NULLIF(ABS(s.amount), 0), 10)
    FROM transaction_splits s, transactions p, accounts ca, accounts pa
    WHERE s.linked_transaction_id = c.id
      AND p.id = s.transaction_id
      AND c.linked_transaction_id = p.id
      AND ca.id = c.account_id
      AND pa.id = p.account_id
      AND s.kind = 'transfer'
      AND c.currency_code <> p.currency_code
      AND c.exchange_rate = 1
      AND s.amount <> 0
      AND c.amount <> 0
      AND SIGN(c.amount) <> SIGN(s.amount)
      AND NOT c.amount_is_provisional
      AND NOT p.amount_is_provisional
      AND c.original_currency_code IS NULL
      AND c.shared_expense_posting_id IS NULL
      AND p.shared_expense_posting_id IS NULL
      AND ca.shared_expense_group_id IS NULL
      AND pa.shared_expense_group_id IS NULL
      AND ROUND(ABS(c.amount) / NULLIF(ABS(s.amount), 0), 10) > 0
      AND ROUND(ABS(c.amount) / NULLIF(ABS(s.amount), 0), 10) < 1e10
      AND ROUND(ABS(c.amount) / NULLIF(ABS(s.amount), 0), 10) <> 1;

    GET DIAGNOSTICS healed_splits = ROW_COUNT;

    IF healed_pairs + healed_splits > 0 THEN
        RAISE NOTICE 'heal_cross_currency_transfer_rate: rewrote exchange_rate 1 to the rate the amounts imply on % transfer leg(s) and % split transfer counterpart(s) (issue #2708)', healed_pairs, healed_splits;
    END IF;
END $$;
