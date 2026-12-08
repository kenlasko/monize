---
title: "QIF import: a distribution's L category becomes its income category (#2932)"
author: Node
date: 2026-12-08
branch: claude/issue-2932
cost: { minutes: 16, tokens: 201249 }
touches:
  - backend/src/import/import-investment-processor.service.ts
  - docs/specs/investment-charges.md
  - website/docs/importing-from-microsoft-money.html
  - website/docs/importing-from-microsoft-money.md
  - website/docs/importing-from-quicken.html
  - website/docs/importing-from-quicken.md
  - website/docs/search-index.json
  - backend/src/categories/category-row-gate.spec.ts
  - backend/src/categories/category-row-gate.ts
  - backend/src/import/import-investment-processor.service.spec.ts
---

## Decided
- `ImportInvestmentProcessorService.processTransaction` resolves `qifTx.category` through `ctx.categoryMap` and keeps it as `income_category_id` only when `actionTakesIncomeCategory(action)` holds and the category is the user's Income category (`categoryIdForInvestmentHolder` in backend/src/categories/category-row-gate.ts, which caches the type per manager, shared with `categoryRowFit`). Otherwise it is null and the row still imports, with no notice, because QIF has no warning list.
- The category half of Money's `Category|[Account]` is now kept, and listed for mapping only when the import uses it (`qifActionUsesCategory`: a distribution or a cash-only action). On SellX, BuyX or a transfer it is dropped, for the same reason the account is.
- The QIF action tables (`CASH_ONLY_SIGN` and the action map) moved to backend/src/import/qif-investment-actions.ts, so the parser and the processor read one list.
- CSV is unchanged: investment mode hides the category column.

## Tried and ruled out
- Listing the Money-form category on every action: a SellX would offer a category nothing uses, which the existing parser test "offers ... no account no row will use" guards against.

## Watch out
- The wizard's create-new mapping always inserts `category_type 'expense'` (`insertCategoryIfAbsent`), and the full import's `createCategoriesFromBlocks` does the same. A child created under an Income parent inherits Income (`categories_sync_type`), so the default "Investment Income:Dividends" works. Anything else is created as Expense and then left off. Making that type choosable is a separate proposal.
- A local helper named `fit(...)` in a spec trips `focused-tests.guard.spec.ts`.
