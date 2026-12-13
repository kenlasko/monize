---
title: "transaction-note guard catches any description cap in ai/query and mcp/tools (#3014)"
author: Node
date: 2026-12-13
branch: claude/issue-3014
cost: { minutes: 13, tokens: 77688 }
touches:
  - backend/src/mcp/tools/tags.tool.spec.ts
  - backend/src/mcp/tools/tags.tool.ts
  - backend/src/tax-forms/tax-form-tool-prep.service.spec.ts
  - backend/src/tax-forms/tax-form-tool-prep.service.ts
  - docs/backend/ai-and-payees.md
  - backend/src/ai/actions/ai-action.types.ts
  - backend/src/ai/actions/ai-actions.service.ts
  - backend/src/ai/actions/ai-actions.tax-forms.spec.ts
  - backend/src/ai/actions/tax-form-commit.ts
  - backend/src/mcp/tools/tax-forms.tool.spec.ts
---

## Decided
- `transaction-note.contract.spec.ts` flags ANY `description: z.string().max(<digits>)` (or `@MaxLength(<digits>)` on description/memo) in `ai/query/`, `mcp/tools/`, `transactions/`, `scheduled-transactions/`, `securities/dto/`. A non-transaction description (a tax form's) is fixed by a named constant, not an exemption: tax form caps live in `src/tax-forms/tax-form-limits.ts`, shared by DTOs, both tool schemas and the prep service.
- A form created with its lines counts `1 + lines` writes on both caps (`taxFormWrites` in `src/ai/actions/tax-form-commit.ts`): AiActionsService.proposedWriteCount / committedWriteCount, and the MCP reserve/record. Max lines per create is 40 so a full create fits the default daily cap of 50.
- A manage_tax_forms batch lets a row take a name an earlier row renames away (`freed` set in prepareMany); a case-only rename frees nothing.

## Watch out
- The NOT_A_TRANSACTION_NOTE exemption map's staleness test only recognises DTO decorators, so exempting a zod schema file there fails the other test.
- `test:changed` did not run this spec locally: it is a `*.contract.spec.ts` that imports none of the changed files, and test:changed adds only the `*.guard.spec.ts` set; run `src/common/*.contract.spec.ts` by hand after touching a tool schema.
