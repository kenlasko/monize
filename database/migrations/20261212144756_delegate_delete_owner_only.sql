-- Delegates delete nothing of the owner's.
--
-- Eleven tables carry a second-party READ arm in their one FOR ALL policy: the
-- delegate's own session (app.real_user_id) reads an owner's accounts,
-- transactions, monthly balances, splits and transaction tags under an active
-- can_read grant, and the owner's categories, payees, tags, category groups,
-- tax forms and lines under any active delegation. WITH CHECK keeps INSERT and
-- UPDATE owner-only, but DELETE consults only USING, so that read arm also let
-- the delegate's session delete the owner's rows. Only the services stood in
-- the way.
--
-- A RESTRICTIVE policy is ANDed with the permissive ones, so each table gains
-- one that admits a DELETE only from the owner's identity
-- (app.current_user_id, which an acting delegate's session also carries) or
-- the audited system bypass. Reads, writes and row locks are unchanged:
-- SELECT ... FOR UPDATE reads UPDATE's USING, which this does not touch.
-- Foreign-key cascades are not subject to row security, so deleting a
-- transaction still removes its splits and tags.
--
-- Idempotent: DROP POLICY IF EXISTS before each CREATE POLICY.

DROP POLICY IF EXISTS accounts_owner_delete ON accounts;
CREATE POLICY accounts_owner_delete ON accounts
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS transactions_owner_delete ON transactions;
CREATE POLICY transactions_owner_delete ON transactions
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS monthly_account_balances_owner_delete ON monthly_account_balances;
CREATE POLICY monthly_account_balances_owner_delete ON monthly_account_balances
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS categories_owner_delete ON categories;
CREATE POLICY categories_owner_delete ON categories
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS payees_owner_delete ON payees;
CREATE POLICY payees_owner_delete ON payees
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS tags_owner_delete ON tags;
CREATE POLICY tags_owner_delete ON tags
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS category_groups_owner_delete ON category_groups;
CREATE POLICY category_groups_owner_delete ON category_groups
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS tax_forms_owner_delete ON tax_forms;
CREATE POLICY tax_forms_owner_delete ON tax_forms
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS tax_form_lines_owner_delete ON tax_form_lines;
CREATE POLICY tax_form_lines_owner_delete ON tax_form_lines
  AS RESTRICTIVE FOR DELETE
  USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

DROP POLICY IF EXISTS transaction_splits_owner_delete ON transaction_splits;
CREATE POLICY transaction_splits_owner_delete ON transaction_splits
  AS RESTRICTIVE FOR DELETE
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM transactions t
    WHERE t.id = transaction_splits.transaction_id
      AND t.user_id = (SELECT app_current_user_id())));

DROP POLICY IF EXISTS transaction_tags_owner_delete ON transaction_tags;
CREATE POLICY transaction_tags_owner_delete ON transaction_tags
  AS RESTRICTIVE FOR DELETE
  USING ((SELECT app_bypass_rls()) OR EXISTS (
    SELECT 1 FROM transactions t
    WHERE t.id = transaction_tags.transaction_id
      AND t.user_id = (SELECT app_current_user_id())));
