---
title: "Investment charges phase 8 (issue 2662): assistant, MCP and email receipts"
author: Node
date: 2026-12-02
branch: claude/issue-2662
cost: { minutes: 71, tokens: 603259 }
touches:
  - backend/src/ai/query/tool-executor.service.ts
  - backend/src/securities/investment-transactions.service.spec.ts
  - backend/src/securities/investment-transactions.service.ts
  - frontend/src/components/ai/BulkConfirmationCard.test.tsx
  - frontend/src/components/ai/BulkConfirmationCard.tsx
  - frontend/src/types/ai.ts
  - backend/src/ai/query/tool-executor.service.spec.ts
  - backend/src/ai/query/tool-input-schemas.ts
  - backend/src/mcp/tool-output-schemas.spec.ts
  - backend/src/mcp/tool-output-schemas.ts
---

## Decided
- Both adapters prepare through InvestmentTransactionsService (`prepareCreateInvestmentSingle`, the new `prepareUpdateInvestmentSingle`, the bulk preparers). Tool rows carry `charges` (category by name or by the id of one of the caller's own categories) and `incomeCategory`; `resolveToolInvestmentCharges` (backend/src/securities/investment-tool-charges.ts) resolves among the caller's own categories only, and the type is refused by id by the preview and the commit (`fitInvestmentCategories`).
- The preview carries `statedCharges` / `statedIncomeCategoryId` only when the request stated them; the descriptor signs them only then (`investmentChargeWriteFields`). A commission-only card therefore commits `commission` alone and the commit resolves it against the stored lines as the preview did, keeping a line's review marker.
- Every commit (assistant confirm, batch rows, every MCP path) builds its request with `createInvestmentCommitArgs` / `updateInvestmentCommitArgs` (backend/src/ai/actions/investment-commit-args.ts). MCP single commits go through `commitCard`.
- `list_investment_transactions` subtotals are `feesByCurrency` / `taxesByCurrency` (keyed by the security's currency, else the account's), never a cross-currency sum; rows carry `chargeCurrency`.
- Email trade profile: the one commission stays one FEE line on a dividend too (spec 7.4, 16), though the issue asked for a TAX line; reported on the PR.

## Tried and ruled out
- `totalFees` / `totalTaxes` as plain numbers: review caught they add amounts across currencies.
- Nullable `category` in the MCP schema: costs tools/list bytes; "" means no category on both surfaces instead.

## Watch out
- tools/list caps were raised by the measured bytes (manage_investment_transactions 4,917, list_investment_transactions 2,720, total 70,231); a reviewer decides on it. An output schema's `z.record` costs about 135 bytes each.
- The MCP spec used dummy descriptors from a mocked builder; it now spies on a real AiActionBuilderService with a stub signer, so a commit reads the descriptor it would sign.
- The MCP commit paths skip the class-validator DTO pass, so a memo is stripped of markup in the shared door (`stripHtml`).
- LlmInvestmentTxRow carries no transaction id, so a model cannot get the `transactionId` an update needs from list_investment_transactions (pre-existing, reported).
