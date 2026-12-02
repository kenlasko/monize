/**
 * Where a stored AI review proposal (`ai_review_requests.proposal`) holds a
 * category or an account id, as SQL/JSON paths. The signed card's descriptor
 * carries the categories (`update_transaction`: `categoryId` and each split
 * line); the account is read from the stored `trade` of an `email_trade`
 * request, which approval rebuilds the card from. An `update_transaction`'s own
 * `accountId` is the reviewed transaction's account, already refused by the
 * transactions that use it, so it is not read.
 */
export const AI_REVIEW_PROPOSAL_CATEGORY_ID_PATHS = [
  "$.action.descriptor.categoryId",
  "$.action.descriptor.splits[*].categoryId",
] as const;
export const AI_REVIEW_PROPOSAL_ACCOUNT_ID_PATHS = [
  "$.trade.accountId",
] as const;
