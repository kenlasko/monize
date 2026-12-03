/**
 * Where a stored AI review proposal (`ai_review_requests.proposal`) holds a
 * category, account, payee or security id, as SQL/JSON paths. The signed card's descriptor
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
/**
 * `update_transaction` holds the payee its `payeeName` resolved to (approval
 * re-resolves by name and would create a deleted payee again, so the delete is
 * refused); `create_investment_transaction` holds the security the ticker
 * resolved to (approval refuses a deleted one).
 */
export const AI_REVIEW_PROPOSAL_PAYEE_ID_PATHS = [
  "$.action.descriptor.payeeId",
] as const;
export const AI_REVIEW_PROPOSAL_SECURITY_ID_PATHS = [
  "$.action.descriptor.securityId",
] as const;
// Only two descriptors are ever stored: `buildCard` (`update_transaction`) and
// `buildTradeCard` (`create_investment_transaction`), so no other descriptor
// kind needs a path. A request that is only `pending` or `claimed` holds no card
// yet and blocks nothing. The undo of creating a payee or security reaches
// these paths through `findPayeeReferences` / `findSecurityReferences`
// (action-history/undo-references.ts), as for a category or an account.
// shortcut: a `proposed` request is rebuilt from its category, payee and ticker
// NAMES at approval
// (`AiReviewWorkService.rebuiltCard`), so the ids above are what the names
// resolved to when the card was signed; a rename that makes a name land on
// another category is not seen. Upgrade if the inbox ever stores resolved ids.
