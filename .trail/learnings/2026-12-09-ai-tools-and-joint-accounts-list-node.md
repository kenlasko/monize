---
title: "AI tools and joint accounts: list_accounts and the manage_transactions create path (#2953)"
author: Node
date: 2026-12-09
branch: claude/issue-2953
cost: { minutes: 47, tokens: 489441 }
touches:
  - backend/test/integration/joint-accounts-ai.integration.spec.ts
  - backend/src/ai/query/tool-executor.service.spec.ts
  - backend/src/mcp/tools/transactions.tool.spec.ts
  - backend/src/mcp/tools/transactions.tool.ts
  - backend/src/transactions/joint-register.service.spec.ts
  - backend/src/transactions/joint-register.service.ts
  - backend/src/transactions/transaction-tool-prep.service.spec.ts
  - backend/src/transactions/transaction-tool-prep.service.ts
  - backend/src/transactions/transactions.service.ts
  - backend/src/ai/query/tool-executor.service.ts
---

## Decided
- `AccountsService.getLlmAccounts` adds `JointAccountsService.jointAccountsFor` rows (isJoint, ownerName, jointPermissions); totals stay the user's own (JointNetWorthScope is never an AI tool's). Skipped while acting: `isActingForAnotherUser(userId)` in `src/common/request-context.ts`.
- A create row resolves own account first, then `JointRegisterService.openJointAccounts` (by name or id; two joint accounts of one name are refused with owners and ids). Category resolves as the OWNER in the grantee's own session (migration-134 read arm). The preview is `JointRegisterService.previewCreate`: jointAccessFor("create"), then `TransactionsService.previewCreate(owner)` under withSystemContext with `actorIsNotOwner`.
- Every AI/MCP create commit goes through `JointRegisterService.createInAccount` (own account -> TransactionsService.create, else the joint register), the branch POST /transactions takes. `TransactionsService.createBulk` takes a `createRow` callback for it.
## Tried and ruled out
- Running the joint preview in the grantee's session: `rulesApplier.previewForRow` reads the owner's transaction_rules, which no read arm covers, so the card would miss rule effects the commit applies.
- Previewing the owner's rules with structural actions: the commit's actorIsNotOwner skips them, so `previewForRow` now takes `{ structuralNotAllowed }`.
- Touching the MCP list_accounts/manage_transactions descriptions: tools-list-budget.spec.ts caps are shrink-only; raising one is the owner's call.
## Watch out
- New TransactionToolPrepService / AiActionsService / McpTransactionsTools / AccountsService constructor params need every spec that builds them (collect-tool-configs.ts, the ai-actions specs, rls-context-smoke).
- Update/delete and list_transactions still do not reach joint rows; attachments on joint rows are refused (REST has none either).
- test/integration/joint-accounts-ai.integration.spec.ts runs under createEnforcedIntegrationModule; a throwaway postgres:18 on another port works with DATABASE_PORT.
