---
title: "manage_tax_forms: one MCP/assistant tool for tax forms and lines (#3014)"
author: Node
date: 2026-12-13
branch: claude/issue-3014
cost: { minutes: 40, tokens: 509723 }
touches:
  - backend/test/integration/tax-forms.integration.spec.ts
  - backend/src/ai/actions/ai-action.types.ts
  - backend/src/ai/actions/ai-actions.tax-forms.spec.ts
  - backend/src/ai/actions/tax-form-commit.ts
  - backend/src/ai/query/tool-executor.tax-forms.spec.ts
  - backend/src/i18n/locales/de/errors.json
  - backend/src/i18n/locales/en/errors.json
  - backend/src/i18n/locales/es/errors.json
  - backend/src/i18n/locales/fr/errors.json
  - backend/src/i18n/locales/hi/errors.json
---

## Decided
- One tool, `manage_tax_forms`, with `list` folded in (read scope, as manage_securities does) plus create/update/delete. An item acts on a line when it carries `line`, else on the form; one call is forms-only or lines-only so a batch_actions envelope stays one operation (six card types: `{create,update,delete}_tax_form[_line]`).
- Door: `TaxFormToolPrepService` (src/tax-forms/tax-form-tool-prep.service.ts); shared zod `manageTaxFormsSchema` (src/ai/query/tax-form-tool-schema.ts); `taxFormCommitRow` (src/tax-forms/tax-form-tool.types.ts) builds both the single descriptor and the batch row; commit is `commitTaxFormRow` (src/ai/actions/tax-form-commit.ts).
- Line lookup: name, number or "number name"; ambiguous text refused listing candidates, never guessed.
- A form create may carry `lines`; `TaxFormsService.create(userId, dto, lines)` writes them in the form's transaction.
- Deletes sign `expectedCategoryCount`; `remove(..., clearReferences, expectedCategories)` refuses (409, `taxFormReferencesChanged`) when more categories use it at confirm.
- tools-list-budget: +2,937 bytes (total 74,666), flagged for owner review like #2094/#3008.

## Tried and ruled out
- `clearReferences: categoryCount > 0` on the descriptor (first cut): a card showing 1 category could clear 30 at confirm. Sign the count instead.

## Watch out
- `line` allows 306 chars (to hold "number name"), so prep caps a cleaned name at 255 itself, or a card is shown that the DTO refuses.
- AiActionsService constructor grew 2 args (taxFormsService, taxFormLinesService): every `new AiActionsService(` in specs needs them; executor specs need a TaxFormToolPrepService provider.
- TransactionConfirmationCard.tsx is near 800 lines; tax form rows live in components/ai/tax-form-card-text.ts, shared by both cards.
- tags.tool.ts' individual-approval loop has no per-card try/catch (a commit failure hides cards already written); fixed for tax forms only.
