---
title: "Joint rows through the AI tools: edits, deletes, reads and what the review caught (#2953)"
author: Node
date: 2026-12-09
branch: claude/issue-2953
cost: { minutes: 27, tokens: 206359 }
touches:
  - docs/specs/joint-accounts.md
  - backend/src/accounts/accounts.service.spec.ts
  - backend/src/accounts/accounts.service.ts
  - backend/src/ai/query/tool-executor.service.spec.ts
  - backend/src/mcp/tools/transactions.tool.spec.ts
  - backend/src/mcp/tools/transactions.tool.ts
  - backend/src/transactions/joint-register.service.spec.ts
  - backend/src/transactions/joint-register.service.ts
  - backend/src/transactions/transaction-tool-prep.service.spec.ts
  - backend/src/transactions/transaction-tool-prep.service.ts
---

## Decided
- Edits/deletes of a joint row: `JointRegisterService.takesJointPath` (not owned, not acting) -> `jointRowAccess` -> `previewUpdate`/`previewDelete` as the owner under withSystemContext; commits through `updateInAccount`/`removeInAccount`. `update` takes `expectedRevision` so the card's revision is held in the owner-identity write.
- `list_transactions` on one joint account: `AccountsService.resolveLedgerReadScope` reads as the owner (register's single-joint-account scope) after `jointAccessFor(..., "read")`; a joint name beside others is refused.
- Joint `list_accounts` rows carry `inTotals: false` instead of a longer MCP description (byte budget).
## Tried and ruled out
- Checking the row's shape (transfer/split) before the grant: it told a caller that another tenant's row exists and what kind. `authorizeRow` decides the grant first and maps its 404 to the transaction's 404.
- Treating the row's own free-text payee, resent unchanged by a card or form, as a new payee: it created a payee on the owner's ledger or refused the edit. `update` keeps it.
- Matching joint account names through `jointAccountsFor` in a read: it computes every balance; `jointGrantsFor` + the account rows is enough.
## Watch out
- Under RLS the owner's `user_preferences` is invisible to the grantee, so any analytics read run "as the owner" in the grantee's session reports in FALLBACK_DEFAULT_CURRENCY (also the REST single-joint-account summaries). Recorded as a follow-up in docs/specs/joint-accounts.md.
- AI review requests never reach a joint row: `AiReviewWorkService` loads the target with `transactionsService.findOne(userId)` first.
