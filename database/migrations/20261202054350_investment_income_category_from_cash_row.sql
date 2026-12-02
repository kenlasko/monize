-- Move an Income category an import stored on the linked cash row of an
-- income action to investment_transactions.income_category_id
-- (docs/specs/investment-charges.md section 11.4, issue #2657, the third
-- phase of #2481).
--
-- The Money and KMyMoney importers put a category on the cash row a
-- distribution generated. The ledger category reports exclude that row by
-- linkage (INV-REPORT-001), and from this release every category consumer
-- does, budgets and the category page included. The category a distribution's
-- gross is reported under is now income_category_id, read by the posting
-- query (investmentCategoryPostingsSql, INV-CHARGE-005), which ships in the
-- same release as this migration.
--
-- Moved: the cash row (transactions.transaction_id) of a cash distribution
-- whose own category is of type income and belongs to the row's owner, when
-- the investment row holds no income category yet. The cash row's category is
-- cleared. Left stored: a category on a trade's cash row, or one of another
-- type; inert, because every category consumer excludes the row by linkage.
-- No amount and no balance moves.
--
-- A restore of an older backup runs the same function for the rows it
-- inserted (backend/src/backup/restore-legacy-normalizations.ts).
--
-- Rollout: a pod of the previous release reads the cash row's category in a
-- budget and not income_category_id, so during the rollout such a pod counts
-- a moved distribution nowhere; nothing it writes conflicts with the move.
--
-- Idempotent: a second run finds no cash row left to move.

CREATE OR REPLACE FUNCTION move_investment_cash_row_income_categories(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    WITH moved AS (
        UPDATE investment_transactions it
           SET income_category_id = t.category_id
          FROM transactions t
          JOIN categories c ON c.id = t.category_id
         WHERE t.id = it.transaction_id
           AND (p_user_id IS NULL OR it.user_id = p_user_id)
           AND it.income_category_id IS NULL
           AND it.action::text IN ('DIVIDEND', 'INTEREST', 'CAPITAL_GAIN',
                                   'CAPITAL_GAIN_SHORT', 'CAPITAL_GAIN_LONG')
           AND c.user_id = it.user_id
           AND c.category_type = 'income'
        RETURNING it.transaction_id
    )
    UPDATE transactions t
       SET category_id = NULL
      FROM moved
     WHERE t.id = moved.transaction_id;
END $fn$;

SELECT move_investment_cash_row_income_categories(NULL);
