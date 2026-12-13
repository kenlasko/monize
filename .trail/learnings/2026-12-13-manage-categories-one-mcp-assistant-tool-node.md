---
title: "manage_categories: one MCP/assistant tool for every category setting (#3015)"
author: Node
date: 2026-12-13
branch: claude/issue-3015
cost: { minutes: 92, tokens: 678891 }
touches:
  - backend/src/i18n/locales/de/errors.json
  - backend/src/i18n/locales/en-US/errors.json
  - backend/src/i18n/locales/es/errors.json
  - backend/src/i18n/locales/fr/errors.json
  - backend/src/i18n/locales/hi/errors.json
  - backend/src/i18n/locales/id/errors.json
  - backend/src/i18n/locales/it/errors.json
  - backend/src/i18n/locales/ja/errors.json
  - backend/src/i18n/locales/ko/errors.json
  - backend/src/i18n/locales/nl/errors.json
---

## Decided
- One write tool `manage_categories` (create/update/delete); `list_categories` stays the read. Door: `CategoryToolPrepService` (src/categories/category-tool-prep.service.ts); shared zod `manageCategoriesSchema` (src/ai/query/category-tool-schema.ts); commit `commitCategoryRow` (src/categories/category-tool-commit.ts). MCP tool registered inside `McpCategoriesTools` so it sits next to list_categories in tools/list order.
- Tool field is `markAs`, never `budgetMark`: INV-CATEGORY-010 guard bans the identifier outside categories/import/backup/etc. Descriptors map markAs -> DTO budgetMark in categories/.
- Tax lines: add/remove by form name + line name/number (shared `tax-form-name-resolution.ts`); descriptor signs full list + `expectedTaxLines`; `CategoriesService.update(..., { expectedTaxLines })` refuses 409 under row lock.
- Plain delete commits with `remove(..., { refuseInvestmentHolders: true })` so an investment row appearing after the card refuses instead of being cleared.
- needsHumanAnswer: update_category carrying applyTaxToDescendants, parentId or categoryType needs a human answer (subtree rewrites).
- Card field labels copied per locale from categories.json into ai.json `confirmAction.categoryFields`; tools-list budget +3,772 bytes (total 78,438) pending owner review.

## Tried and ruled out
- `useTranslations('categories')` in the AI cards: BulkConfirmationCard is in the public shell, so client-messages.guard demands the namespace in PUBLIC_CLIENT_NAMESPACES (~10KB/locale on every page).
- Running prettier on frontend files: frontend uses eslint only; prettier rewrote whole files (double quotes). Don't.

## Watch out
- category-classification.guard: a new file that sets `.budgetMark =`/`.taxTreatment =` must be added to WRITERS (and must call the fit checks); `.taxTreatment = null` is allowed only in categories.service/category-classification (use `withoutUnfitTreatment`).
- duplicate-functions guard flags identical helper bodies across files (e.g. a copied cleanOptional).
- TransactionConfirmationCard.tsx is near 800 lines; tax-form and category cards go through `reference-data-card.ts`.
- AiActionsService and ToolExecutorService constructors grew (CategoriesService, CategoryToolPrepService): every spec constructing them needs the extra arg/provider.
