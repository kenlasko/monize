-- Exclude the cash half of an investment pair whose brokerage half is excluded
-- from net worth (issue #3299).
--
-- A pair is one account to the user, and the Accounts page shows and filters it
-- by the brokerage half's flag. The edit form saved the flag on that half
-- alone, so the account read as excluded while its cash still counted. The code
-- now writes both halves; this heals the pairs already saved that way, closed
-- ones included, since a closed account cannot be edited.
--
-- Only this direction: a cash half excluded on its own was set on the cash
-- account itself, and says nothing about the securities beside it.
--
-- Idempotent: a healed cash half no longer matches.
UPDATE accounts cash
   SET exclude_from_net_worth = true
  FROM accounts brokerage
 WHERE cash.account_sub_type = 'INVESTMENT_CASH'
   AND brokerage.account_sub_type = 'INVESTMENT_BROKERAGE'
   AND brokerage.linked_account_id = cash.id
   AND brokerage.user_id = cash.user_id
   AND brokerage.exclude_from_net_worth = true
   AND cash.exclude_from_net_worth IS DISTINCT FROM true;
