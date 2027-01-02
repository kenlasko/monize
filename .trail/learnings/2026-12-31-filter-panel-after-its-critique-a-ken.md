---
title: "Filter panel after its critique: a mixed-currency balance is withheld, pages adapt beside the panel, and lists offer only what the rows use"
author: Ken
date: 2026-12-31
branch: main
cost: { minutes: 7, tokens: 77879 }
id: l-a1f0366b
scope: repo
status: active
src: agent
touches:
  - backend/src/transactions/transactions.service.ts
  - frontend/src/components/layout/SwipeShell.tsx
  - frontend/src/lib/categoryUtils.ts
---

## Decided
Ken (2026-12-31) chose these after a design critique of the shared filter panel (27/40, 57 findings). Not built yet when this was written.
- All 57 findings are to be fixed, not only the 5 major ones.
- A filtered register that lists several currencies shows no Balance and says why, because it added dollars and bitcoin unconverted. With one currency the column stays, captioned as a filtered total.
- The panel stays docked on narrow screens and the page lays out for the space left beside it. The column being filtered stays in view and Balance is dropped first.
- Lists in the panel offer only what the rows use: categories and accounts on Bills & Deposits, currencies on Transactions. For the Bills accounts this changes the 2026-12-30 decision to list every account.

## Tried and ruled out
Offered and not chosen: converting the filtered balance to the reader's currency, or never showing it when filtered; letting the panel float over the page below 1280 pixels; full lists with a count on each choice. Ken picked from options and gave no reasons.

## Watch out
- Saved account filters on Bills & Deposits are still named, applied and replaced against every account. Only the choices on offer get shorter, or a saved filter loses accounts when it is replaced.
- Select All differs by section: on Tags it narrows to tagged rows, on Category it drops the rows without a category that counts, on Payee it takes the filter off.
- The search box on Transactions stores a typed parent category without its subcategories, while Bills & Deposits adds them.

In the code: findings F1 to F57 in `.impeccable/critique/2026-12-31T14-07-56Z__frontend-src-components-filters-filterpanel-tsx.md` (git-ignored, on Ken's machine); `startingBalanceWithheld` in `backend/src/transactions/transactions.service.ts`; `lg:pr-94` in `frontend/src/components/layout/SwipeShell.tsx`; `buildDescendantIdSet` in `frontend/src/lib/categoryUtils.ts`.
