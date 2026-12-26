-- Exclude the cash half of a shared investment pair for a grantee who already
-- excluded its brokerage half from their own net worth (issue #3299).
--
-- The grantee's side of 20261226165412_investment_pair_net_worth_exclusion.sql:
-- their choice is a row in delegate_net_worth_exclusions, and the toggle wrote
-- one for the half it was used on alone, so the account read as excluded while
-- its cash still counted.
--
-- Same conditions as JointAccountsService.setNetWorthExclusion: the cash half
-- is shared with them as joint and readable under the same delegation. Its
-- status is not asked, so a delegation that is active again later is healed.
-- Only this direction, for the reason given in the owner's migration.
--
-- Idempotent: a row that exists is left as it is.
INSERT INTO delegate_net_worth_exclusions (delegate_user_id, account_id)
SELECT excluded.delegate_user_id, cash.id
  FROM delegate_net_worth_exclusions excluded
  JOIN accounts brokerage
    ON brokerage.id = excluded.account_id
   AND brokerage.account_sub_type = 'INVESTMENT_BROKERAGE'
  JOIN accounts cash
    ON cash.id = brokerage.linked_account_id
   AND cash.user_id = brokerage.user_id
   AND cash.account_sub_type = 'INVESTMENT_CASH'
  JOIN account_delegates delegation
    ON delegation.delegate_user_id = excluded.delegate_user_id
   AND delegation.owner_user_id = brokerage.user_id
  JOIN account_delegate_grants brokerage_grant
    ON brokerage_grant.delegation_id = delegation.id
   AND brokerage_grant.account_id = brokerage.id
   AND brokerage_grant.is_joint = true
   AND brokerage_grant.can_read = true
  JOIN account_delegate_grants cash_grant
    ON cash_grant.delegation_id = delegation.id
   AND cash_grant.account_id = cash.id
   AND cash_grant.is_joint = true
   AND cash_grant.can_read = true
ON CONFLICT (delegate_user_id, account_id) DO NOTHING;
