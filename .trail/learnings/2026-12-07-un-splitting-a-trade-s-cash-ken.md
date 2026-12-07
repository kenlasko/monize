---
title: "Un-splitting a trade's cash side is an empty splits list on the tools and a shell dialog in the app"
author: Ken
date: 2026-12-07
branch: feat/unsplit-cash-leg-surfaces
cost: { minutes: 23, tokens: 75295 }
id: l-689f9e21
scope: repo
status: active
src: agent
touches:
  - frontend/src/components/investments/InvestmentRegisterPanel.tsx
  - frontend/src/components/investments/InvestmentTransactionForm.tsx
  - frontend/src/components/investments/InvestmentTransactionList.tsx
  - frontend/src/components/layout/SwipeShell.tsx
  - frontend/src/components/transactions/TransactionList.tsx
  - frontend/src/components/transactions/UnsplitCashLegDialog.test.tsx
  - frontend/src/components/transactions/UnsplitCashLegDialog.tsx
  - frontend/src/components/transactions/UnsplitCashLegHost.tsx
  - frontend/src/components/transactions/unsplit-cash-leg-line.ts
  - frontend/src/hooks/useInvestmentData.test.tsx
---

## Decided
- The assistant and MCP take an un-split as a `manage_transactions` update whose `splits` is `[]` (the repair the INVESTMENT_CASH_LEG_SPLIT refusal already names), routed by `isUnsplitRequest` to `TransactionToolPrepService.prepareUnsplit`, not a new tool: a new MCP tool grows the tools/list byte budget, and the refusal text is where the model learns the repair.
- `prepareUnsplit` judges "nothing else sent with it" on the item as the model sent it, not on `toUpdateRow`'s mapping: that mapping drops `accountName`, `attachments` and the transfer fields, so the agent's first draft silently ignored them.
- The card type is `delete_cash_leg_splits` on purpose: `needsHumanAnswer` refuses any `delete_*` round no human answered (INV-MCP-005), and removing lines and other accounts' legs should be in that class.
- The app offers the action through one store (`offerUnsplitForRefusal`) and one dialog mounted in `SwipeShell`, because five surfaces can meet the refusal (investment form save, status cycle, three delete paths) and the Investments page's delete lives in a hook that cannot render a dialog.
Each line in the un-split preview carries isTransfer, set from the split's own transferAccountId or linkedTransactionId. The app dialog, the assistant's card and MCP key the "Transfer with X" wording and the "its transaction in the other account is deleted" warning on that flag. When the name is unknown they say "another account".

## Watch out
- `POST /transactions/:id/unsplit-cash-leg` takes no `expectedRevision`, so the app's commit is not checked against the preview it showed; the AI and MCP cards are (they sign `revision`). Adding a body to the route is a separate change.
- `prepareUpdate` refuses an empty `splits` list, so a batch row carrying one is skipped by index with the un-split message, never read as "a split set with no lines".
In the code: backend/src/transactions/transaction-tool-prep.service.ts (`isUnsplitRequest`, `prepareUnsplit`), backend/src/mcp/tools/transactions.tool.ts (`manageUnsplit`), frontend/src/store/unsplitCashLegStore.ts, frontend/src/components/transactions/UnsplitCashLegDialog.tsx.
The app's POST /transactions/:id/unsplit-cash-leg requires expectedRevision (string or null) from the preview, so a client that sends no body gets a 400. The dialog reloads its preview on a 409 rather than toasting the assistant-worded message.

In the code:
- backend/src/transactions/transactions.service.ts previewUnsplitInvestmentCashLeg: isTransfer
- backend/src/transactions/transaction-tool-prep.service.ts: unsplitLegAccount, unsplitTransferClause
- frontend/src/components/transactions/unsplit-cash-leg-line.ts: unsplitCashLegLineText, removesTransferLegs
- frontend i18n key transactions.unsplitCashLeg.otherAccount

## Tried and ruled out
Keying on transferAccountName, as the first version did. The name comes from a joined relation that is null when the reader cannot see the other account. Such a line was then listed as "Uncategorized" with no warning, while the commit still deleted its transaction in that account.
