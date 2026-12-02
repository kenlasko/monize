---
title: "Investment charges phase 7 (issue 2661): what the importers ran into"
author: Node
date: 2026-12-02
branch: claude/issue-2661
cost: { minutes: 1, tokens: 1373 }
touches:
  - backend/src/import/mny/writers/write-investments.ts
  - backend/src/securities/investment-charge-lines.ts
  - frontend/src/lib/binary-import-format.ts
---

## Decided
- Money and KMyMoney share one writer (`backend/src/import/mny/writers/write-investments.ts`). `MappedInvestmentTransaction.categoryHandle` was renamed `incomeCategoryHandle` and now lands on `investment_transactions.income_category_id`; the cash row the writer creates holds no category. `charges` (optional) carries a file's lines; absent means the legacy one FEE line from `commission` (`writeImportedChargeLines`, `backend/src/securities/investment-charge-lines.ts`).
- Category types are checked at write time, not map time: a file category is merged into the person's own by name, so its type is only known after `writeCategories`. `categoryTypesAmong` reads them; `fitMnyInvestmentCategory` leaves a misfit off and the writer returns a commit-time `investmentCategoryNotHeld` warning.
- An importer never refuses a row for its lines or categories: KMyMoney's refusal path is `cashOnly`, which drops the shares. A row of more than 20 fee splits, or with a refund split, keeps its one summed commission as before; categories it cannot keep are listed.
- KMyMoney lines are rounded one by one and the residual goes on the last line, so they sum to the commission the row always stored.

## Tried and ruled out
- Warning on every Money investment row with a category: `money2002.mny`'s 60 ADD_SHARES rows carry one, and the preview test caps the payload. Only rows whose category sat on a cash row (`cashAmount !== 0`) are reported.
- Substring auto-match for the CSV tax column: 'Amount after tax' was taken as the tax and doubled a dividend's gross.
- Rejecting a CSV dividend whose commission cell is unreadable: broker files write N/A there; it reads as unknown, as Q and P do.

## Watch out
- Adding a warning code touches MNY_WARNING_CODES, KMY_WARNING_CODES (and the count in kmy-warnings.spec.ts), the frontend copy in `frontend/src/lib/binary-import-format.ts` and its test, and `mnyWarnings`/`kmyWarnings` in all 19 locales (the parity test fails otherwise).
- Until phase 3 ships the posting query, an imported distribution's income category counts in no category figure, since the cash row lost its category here.
- `kmy-map-investments.test-helpers.ts` accounts get ordinals by position; WHT was added at the end and is ordinal 22, not 21.
