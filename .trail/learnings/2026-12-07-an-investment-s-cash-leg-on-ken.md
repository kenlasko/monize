---
title: "An investment's cash leg on the ordinary transaction paths (#2846)"
author: Ken
date: 2026-12-07
branch: fix/investment-cash-leg-direct-edit
cost: { minutes: 1, tokens: 0 }
id: l-662973f7
scope: repo
status: active
src: agent
touches:
  - backend/src/transactions/transactions.service.ts
  - backend/src/transactions/transaction-split.service.ts
  - backend/src/transactions/transaction-transfer.service.ts
  - backend/test/integration/investment-cash-leg-direct-edit.integration.spec.ts
---

## Decided
- The trade owns its cash leg (`investment_transactions.transaction_id`). `TransactionsService.update` already refused amount, account, date and VOID changes and `remove`/`removeAny`/bulk delete refused the delete (`investmentCashLegLocked` in `void-status-transition.util.ts`). The one structural hole was a split set: `update` with `splits`, `updateSplits`, `addSplit`, `removeSplit` all wrote one, and a transfer line put money in another account; deleting the trade then deleted the leg and stranded the line's counterpart (INV-TRANSFER-001). All four now refuse putting lines on the leg under the parent's row lock (`investmentCashLegLocked`); an empty split array is allowed, as the repair.
- A cash leg split before that refusal is held too: `updateSplitTransferLeg` refuses an amount change when the locked parent is a cash leg (it re-totals the parent), and `remove()` refuses a leg whose split parent is one (`removeParentTransaction` deletes the parent with the leg).
- Payee, memo, category, tags and reconciliation state stay editable on the leg: they move no balance, every category figure excludes the leg by linkage, and the next investment edit rewrites payee/memo through `computeCashLeg` anyway.
- The register edit and the investment edit both `lockTransactionRow` the leg and compare against the locked row, so they serialize; a form resend built before the trade changed is refused, not written (two-connection case in the integration spec).

- A cash leg split before that (only API, assistant or MCP could) blocks its trade: `update`, `updateStatus`, `remove`, `removeAll` and the update/delete previews refuse through `assertInvestmentCashLegsNotSplit` with its own key, `errors.transactions.investmentCashLegSplit` (every locale), until `PATCH /transactions/:id` with `splits: []` empties it. Undo of that emptying is refused too (action-history).

## Tried and ruled out
- Unsplitting the leg inside the trade's own edit, VOID or delete (reverted on review): it deleted the person's transfer rows in another account without telling them, undo and un-void did not bring them back, and those accounts missed the post-commit recompute.
- Guarding `removeAny` for a split line's leg: already refused, because it routes the leg to `removeTransfer`, which checks every locked leg including the split parent. Only the direct `remove()` (joint register, import, bank sync) needed it.
- Rule runs: `loadCandidateUnits` applies `applyInvestmentTransactionFilters`, so a cash leg is never a candidate; no change needed.

## Watch out
- The frontend never edits a cash leg through the register form (`cash-row-edit.ts`, `transactions/page.tsx` route it to `/investments?edit=`), so only API, assistant and MCP callers reach these refusals. The assistant's and MCP's cards (`previewUpdate`, `previewDelete`, `previewUpdateTransfer`) ask the same `editChangesCashLegFigures` / `assertNoInvestmentCashLeg` the commits ask; a new refusal on the cash leg goes in those helpers, not inline.
- Split service unit specs assert `manager.query` was not called; the ownership read is a `query`, so those assertions filter it out (`writeQueryCalls`).
