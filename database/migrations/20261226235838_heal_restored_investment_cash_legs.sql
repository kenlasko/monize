-- Repair the imported investment entries a restored backup brought back in the
-- format from before issue #2436, and the ones an edit has doubled since
-- (issue #3318).
--
-- 20261126140130_heal_imported_investment_cash_leg_shape.sql repaired that
-- format in the rows a database held when it ran, once. A backup taken before
-- it, restored later, brought the old rows back and nothing repaired them. The
-- repair is now a SQL function: this file runs it over every row once, for the
-- databases that already restored such a backup, and every restore runs it for
-- the rows it inserted (backend/src/backup/restore-imported-cash-legs.ts).
--
-- Two shapes are matched, both of an investment row in an
-- INVESTMENT_BROKERAGE account whose transaction_id names one of two top-level,
-- non-split transfer rows of the same owner that link each other, and which no
-- other investment row names:
--
--   * the old format: the named row is in the brokerage itself and the other,
--     the real cash row, is in the brokerage's linked cash account. The
--     investment row is pointed at the cash row and the brokerage-side row is
--     deleted, as the earlier migration did (its header has the reasoning);
--   * a doubled entry: an edit of an entry in the old format keeps the row
--     transaction_id names (#2370), so it moved the brokerage-side row beside
--     the original cash row, and the cash counts twice. Both rows are then in
--     one cash account, which no other writer produces; or, when the edit also
--     chose a funding account or another brokerage, in two. The latter is
--     matched only when both amounts have one sign: the sides of a real transfer
--     have opposite ones, and a Money import can have a trade name one of them.
--     The named row holds what the edit wrote and stays; the original is
--     deleted.
--
-- The row that stays is no longer a transfer; it takes the tags of the deleted
-- one, and its category, payee, reference number and external id where it has
-- none. A Transfer category is dropped, since only a transfer may hold one, and
-- a distribution's Income category goes to the investment row, where
-- 20261202054350 put every other one. What the deleted row contributed to its
-- account's current_balance is reversed (nothing for a VOID row or one dated
-- after its owner's today), a VOID trade's active cash row is voided, and the
-- monthly_account_balances of each account that moved are deleted for the next
-- read to rebuild.
--
-- An entry is left as it is, and named in a NOTICE, when something is attached
-- to the row that would go ('attached'), when the trade and the cash row
-- disagree about VOID in a way the rows do not settle ('void'), when a
-- reconciled cash row would be voided or deleted ('reconciled'), or when a
-- doubled entry's edit wrote its cash at a rate of 1 that is not known to be the
-- real one ('rate'); it is when the security is in the cash row's currency.
--
-- Rollout: a pod of the previous release reads and writes the repaired shape,
-- which is the one it writes itself. The matched rows are locked before they
-- are changed, so an edit in flight is not overwritten.
--
-- Re-runnable: a repaired entry names a row that is no transfer, so a second
-- pass selects only the entries left as they are.

CREATE OR REPLACE FUNCTION heal_imported_investment_cash_legs(p_user_id uuid)
RETURNS TABLE (investment_id uuid, outcome text)
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
    h RECORD;
    v_kept transactions%ROWTYPE;
    v_gone transactions%ROWTYPE;
    v_owner uuid;
    v_today date;
    v_void_kept boolean;
    v_category uuid;
    v_category_type text;
BEGIN
    FOR h IN
        SELECT it.id AS trade_id,
               it.user_id AS owner_id,
               it.status = 'VOID' AS trade_void,
               named.account_id <> it.account_id AS doubled,
               s.currency_code AS security_currency,
               COALESCE(s.currency_code, a.currency_code) AS trade_currency,
               named AS named_row,
               other AS other_row
          FROM investment_transactions it
          JOIN accounts a ON a.id = it.account_id
          JOIN transactions named ON named.id = it.transaction_id
          JOIN transactions other ON other.id = named.linked_transaction_id
          LEFT JOIN securities s ON s.id = it.security_id
         WHERE (p_user_id IS NULL OR it.user_id = p_user_id)
           AND a.account_sub_type = 'INVESTMENT_BROKERAGE'
           AND a.shared_expense_group_id IS NULL
           AND other.linked_transaction_id = named.id
           AND CASE WHEN named.account_id = it.account_id
                    THEN other.account_id = a.linked_account_id
                         AND other.account_id <> it.account_id
                    WHEN other.account_id = named.account_id
                    THEN true
                    -- The sides of a real transfer have opposite signs, and a
                    -- Money import can have a trade name one of them.
                    ELSE named.amount <> 0
                         AND sign(named.amount) = sign(other.amount)
               END
           AND named.user_id = it.user_id
           AND named.is_transfer = true
           AND COALESCE(named.is_split, false) = false
           AND named.parent_transaction_id IS NULL
           AND named.shared_expense_posting_id IS NULL
           AND other.user_id = it.user_id
           AND other.is_transfer = true
           AND COALESCE(other.is_split, false) = false
           AND other.parent_transaction_id IS NULL
           AND other.shared_expense_posting_id IS NULL
           AND NOT EXISTS (
               SELECT 1 FROM accounts ca
                WHERE ca.id IN (named.account_id, other.account_id)
                  AND ca.shared_expense_group_id IS NOT NULL)
           -- One investment row per pair.
           AND NOT EXISTS (
               SELECT 1 FROM investment_transactions o
                WHERE o.id <> it.id
                  AND o.transaction_id IN (named.id, other.id))
         ORDER BY it.user_id, it.id
           FOR UPDATE OF it, named, other
    LOOP
        investment_id := h.trade_id;
        -- Old format: the other row is the cash row and stays. Doubled: the
        -- named row is the one the edit moved and stays.
        IF h.doubled THEN
            v_kept := h.named_row;
            v_gone := h.other_row;
        ELSE
            v_kept := h.other_row;
            v_gone := h.named_row;
        END IF;

        -- Deleting the row would destroy or orphan something attached to it.
        IF EXISTS (SELECT 1 FROM transaction_attachments x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM warranties x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM email_receipts x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM deliveries x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM scheduled_transaction_postings x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM bank_sync_imported_transactions x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM kmy_sync_transaction_rows x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM transaction_splits x
                       WHERE x.transaction_id = v_gone.id OR x.linked_transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM transactions x
                       WHERE x.parent_transaction_id = v_gone.id
                          OR (x.linked_transaction_id = v_gone.id AND x.id <> v_kept.id))
           OR EXISTS (SELECT 1 FROM shared_ledger_links x WHERE x.transaction_id = v_gone.id)
           OR EXISTS (SELECT 1 FROM shared_transaction_links x WHERE x.transaction_id = v_gone.id)
        THEN
            outcome := 'attached';
            RETURN NEXT;
            CONTINUE;
        END IF;

        -- An active trade over a VOID cash row: the rows do not say whether the
        -- person meant to void the trade or only its cash. In a doubled entry
        -- the edit wrote the trade's status on the kept row, so either
        -- disagreement was made by hand afterwards.
        IF (v_kept.status = 'VOID' AND NOT h.trade_void)
           OR (h.doubled AND h.trade_void AND v_kept.status IS DISTINCT FROM 'VOID')
        THEN
            outcome := 'void';
            RETURN NEXT;
            CONTINUE;
        END IF;

        -- Voiding or deleting a reconciled cash row would change a balance the
        -- person has reconciled. A reconciled brokerage-side row is the
        -- phantom itself and goes.
        v_void_kept := h.trade_void AND v_kept.status IS DISTINCT FROM 'VOID';
        IF (v_void_kept AND v_kept.status = 'RECONCILED') OR (h.doubled AND v_gone.status = 'RECONCILED') THEN
            outcome := 'reconciled';
            RETURN NEXT;
            CONTINUE;
        END IF;

        -- The old importer kept the conversion rate on the cash row alone, so
        -- an edit that named none wrote the amount unconverted, at 1. The
        -- original is then the only row that knows a rate. 1 is the real rate
        -- when the security is in the cash row's currency, as after an edit that
        -- changed the security. An entry with no security does not say what its
        -- amount was in: the original's rate decides, or for rows in two
        -- currencies, which share none, the brokerage's currency.
        IF h.doubled AND v_kept.exchange_rate = 1
           AND h.security_currency IS DISTINCT FROM v_kept.currency_code
           AND (CASE WHEN v_kept.currency_code = v_gone.currency_code
                     THEN v_gone.exchange_rate <> 1
                     ELSE v_kept.currency_code <> h.trade_currency
                END)
        THEN
            outcome := 'rate';
            RETURN NEXT;
            CONTINUE;
        END IF;

        -- The owner's today, as users-by-timezone.util.ts resolves it: the
        -- preference, else the last client zone, else UTC (an unknown zone
        -- name also reads as UTC).
        IF v_owner IS DISTINCT FROM h.owner_id THEN
            v_owner := h.owner_id;
            SELECT (now() AT TIME ZONE COALESCE(
                       (SELECT n.name
                          FROM pg_timezone_names n
                         WHERE n.name = COALESCE(
                                   NULLIF(NULLIF(btrim(p.timezone), ''), 'browser'),
                                   NULLIF(NULLIF(btrim(p.last_client_timezone), ''), 'browser'))
                         LIMIT 1),
                       'UTC'))::date
              INTO v_today
              FROM (SELECT 1) one
              LEFT JOIN user_preferences p ON p.user_id = h.owner_id;
        END IF;

        -- The investment row names the kept row before the other goes, so the
        -- foreign key's ON DELETE SET NULL has nothing left to clear.
        UPDATE investment_transactions t
           SET transaction_id = v_kept.id
         WHERE t.id = h.trade_id
           AND t.transaction_id IS DISTINCT FROM v_kept.id;

        INSERT INTO transaction_tags (transaction_id, tag_id)
        SELECT v_kept.id, tt.tag_id
          FROM transaction_tags tt
         WHERE tt.transaction_id = v_gone.id
        ON CONFLICT DO NOTHING;

        -- Before the update below: external_id is unique in an account, and
        -- means nothing in another one, where it may name a different row.
        DELETE FROM transactions t WHERE t.id = v_gone.id;

        -- What a person set on the row that goes stays where the other has
        -- none, as an edit in place keeps it. A Transfer category goes only on
        -- a transfer (trg_transactions_category_fits_update), which the kept
        -- row stops being; the Income category of a distribution is the
        -- investment row's (move_investment_cash_row_income_categories).
        v_category := NULL;
        v_category_type := NULL;
        SELECT c.id, c.category_type INTO v_category, v_category_type
          FROM categories c
         WHERE c.id IN (v_kept.category_id, v_gone.category_id)
           AND c.category_type <> 'transfer'
         ORDER BY c.id = v_kept.category_id DESC NULLS LAST
         LIMIT 1;
        IF v_category_type = 'income' THEN
            UPDATE investment_transactions t
               SET income_category_id = v_category
             WHERE t.id = h.trade_id
               AND t.income_category_id IS NULL
               AND t.action::text IN ('DIVIDEND', 'INTEREST', 'CAPITAL_GAIN',
                                      'CAPITAL_GAIN_SHORT', 'CAPITAL_GAIN_LONG');
            IF FOUND THEN
                v_category := NULL;
            END IF;
        END IF;

        UPDATE transactions t
           SET is_transfer = false,
               linked_transaction_id = NULL,
               status = CASE WHEN v_void_kept THEN 'VOID' ELSE t.status END,
               category_id = v_category,
               payee_id = COALESCE(t.payee_id, v_gone.payee_id),
               reference_number = COALESCE(t.reference_number, v_gone.reference_number),
               external_id = COALESCE(t.external_id,
                                      CASE WHEN v_gone.account_id = v_kept.account_id
                                           THEN v_gone.external_id END)
         WHERE t.id = v_kept.id;

        -- The deleted-transactions audit shows a replaced row as replaced, not
        -- as something the person deleted.
        UPDATE deleted_transactions d
           SET superseded_by = v_kept.id
         WHERE d.transaction_id = v_gone.id
           AND d.user_id = h.owner_id
           AND d.superseded_by IS NULL;

        -- A row is in its account's balance unless it is VOID or dated after
        -- its owner's today (deletionBalanceEffect).
        IF v_gone.status IS DISTINCT FROM 'VOID' AND v_gone.transaction_date <= v_today AND v_gone.amount <> 0 THEN
            UPDATE accounts acc
               SET current_balance = acc.current_balance - v_gone.amount
             WHERE acc.id = v_gone.account_id;
        END IF;
        IF v_void_kept AND v_kept.transaction_date <= v_today AND v_kept.amount <> 0 THEN
            UPDATE accounts acc
               SET current_balance = acc.current_balance - v_kept.amount
             WHERE acc.id = v_kept.account_id;
        END IF;

        -- Derived; NetWorthService rebuilds them on the next read.
        DELETE FROM monthly_account_balances mab
         WHERE mab.account_id = v_gone.account_id
            OR (v_void_kept AND mab.account_id = v_kept.account_id);

        outcome := 'repaired';
        RETURN NEXT;
    END LOOP;
END $fn$;

DO $$
DECLARE
    repaired INTEGER;
    unrepaired TEXT;
BEGIN
    SELECT count(*) FILTER (WHERE r.outcome = 'repaired'),
           string_agg(r.outcome || ' ' || r.investment_id, ', '
                      ORDER BY r.outcome, r.investment_id)
               FILTER (WHERE r.outcome <> 'repaired')
      INTO repaired, unrepaired
      FROM heal_imported_investment_cash_legs(NULL) r;

    IF repaired > 0 THEN
        RAISE NOTICE 'heal_restored_investment_cash_legs: repaired the cash side of % imported investment row(s) (issue #3318)', repaired;
    END IF;
    IF unrepaired IS NOT NULL THEN
        RAISE NOTICE 'heal_restored_investment_cash_legs: left investment row(s) unrepaired; repair by hand: %', unrepaired;
    END IF;
END $$;
