---
title: "MCP/assistant payee aliases, backfill and merge (#3008)"
author: Node
date: 2026-12-12
branch: claude/issue-3008
cost: { minutes: 62, tokens: 487359 }
touches:
  - backend/src/ai/actions/ai-action-builder.service.ts
  - backend/src/ai/actions/ai-action.types.ts
  - backend/src/ai/query/tool-executor.service.ts
  - backend/src/mcp/tools/payees.tool.spec.ts
  - backend/src/mcp/tools/payees.tool.ts
  - backend/src/payees/payee-tool-prep.service.spec.ts
  - backend/src/payees/payee-tool-prep.service.ts
  - backend/src/payees/payees.service.spec.ts
  - backend/src/payees/payees.service.ts
  - docs/backend/ai-and-payees.md
---

## Decided
- Alias edits ride on `manage_payees` update (`addAliases`, `removeAliases`, `applyCategoryToUncategorized`); merge is `operation: "merge"` with `name`, `into`, `addAsAlias`. Logic on `PayeesService` (`previewUpdatePayee`, `previewMergePayee`) and `src/payees/payee-alias-changes.ts`; every commit path builds through `src/ai/actions/payee-commit-args.ts`.
- Alias changes commit via a 4th arg to `PayeesService.update` (not the REST DTO), inside the update's `withScopedDb`, so a refused alias rolls the edit back. Descriptor carries `removeAliasIds`, card carries texts.
- Backfill reuses REST `applyCategoryToTransactions: "uncategorized"`; preview counts 0 for a stored Transfer default (`categoryIdForCategoryRow`).
- `merge_payee` counts as a delete for INV-MCP-005 (`deletesRecords` in `mcp-confirm.ts`), for both the action type and a `batch_actions` operation; otherwise a one-row merge batch passed as a single edit.
- `manageOperation(...extra)` in schema-fragments takes extra operations; a literal `z.enum(["create","update","delete"])` copy is banned by a guard.

## Tried and ruled out
- Adding a steering sentence to the MCP `manage_transaction_rules` description: it pushes the description past the 2,000-char contract in `tools-list-budget.spec.ts`. Steering lives in `manage_payees` (and the assistant's rules description, which has no such cap).
- Running reconciled-lock `assertReconciledRowsMatchingMutable` in a preview: it takes `FOR UPDATE` locks. Preview uses `isReconciledLockEnabled` + a plain count instead.

## Watch out
- `tools-list-budget.spec.ts` caps are a reviewed ratchet: the +722-byte manage_payees raise is pending owner approval.
- `phone-normalization.guard.spec.ts` PASSES_THROUGH tracks which file builds the UpdatePayeeDto; moving commit code moves the entry.
- Bulk previews check rows independently: cross-row conflicts (aliases, chained merges) need an explicit running set in the prep service.
- Frontend `--ignore-scripts` install skips patch-package, which fails `next-body-streams.test.ts`; run `npx patch-package`.
- Backend tsc/jest need `--max-old-space-size=4096` here; run jest with `--maxWorkers` 1-2.
- Payee backfill (`payee-backfill.util.ts`) skips RECONCILED rows under the reconciled lock, in its counts too; a payee edit carrying `applyCategoryToTransactions` is a many-row write for INV-MCP-005 (`recategorizesRows`). Undo restores payee columns only, so an alias-only edit records no history entry.
